import "server-only";
import type { Document, Filter, ObjectId } from "mongodb";
import { z } from "zod";
import { checkNickname } from "../account/nickname.ts";
import type { Player } from "../auth/player.ts";
import type { Base, TableName } from "../data/rows.ts";
import type { Data, Table } from "../data/table.ts";
import { conflict, invalid, notFound } from "../http/errors.ts";
import { audit, between, choiceParam, idParam, page, reasonField, timeParam, view } from "./common.ts";
import { CONTENT, orDuplicate } from "./content.ts";

type AnyRow = Base & Document;
interface Restorable { table: TableName; parents: Record<string, TableName>; unique: string[]; status: boolean }

const TYPES: Record<string, Restorable> = {
  ...CONTENT,
  missions: { table: "mission", parents: { stage_id: "stage" }, unique: [], status: false },
  campaigns: { table: "campaign", parents: {}, unique: [], status: true },
  "reward-tiers": { table: "reward_tier", parents: { campaign_id: "campaign", badge_id: "badge" }, unique: [], status: false },
  players: { table: "user_profile", parents: {}, unique: ["nickname"], status: false },
};

/** New values for fields that someone else has taken in the meantime. */
export const restoreBody = z.strictObject({
  reason: reasonField,
  values: z.strictObject({
    name: z.string().trim().min(1).max(120), code: z.string().regex(/^[a-z0-9-]{1,40}$/), order_no: z.int().min(1).max(1000),
    slot_no: z.int().min(1).max(3), nickname: z.string().max(200),
  }).partial().optional(),
});

const typeOf = (name: string): Restorable => {
  const type = Object.hasOwn(TYPES, name) ? TYPES[name] : undefined;
  if (!type) throw notFound("ข้อมูลชนิดนี้");
  return type;
};
const deletedRows = (data: Data, type: Restorable) => data.table(type.table).withDeleted() as unknown as Table<AnyRow>;

export function listDeleted(data: Data, url: URL) {
  const name = choiceParam(url, "type", Object.keys(TYPES));
  if (!name) throw invalid("ต้องเลือก type", { choices: Object.keys(TYPES) });
  const type = typeOf(name);
  const [by, when] = [idParam(url, "deleted_by"), between(timeParam(url, "from"), timeParam(url, "to"))];
  const filter: Document = {
    deleted_at: { $ne: null, ...when }, ...(by ? { deleted_by: by } : {}),
    ...(type.table === "user_profile" ? { erased_at: null, is_guest: false } : {}),
  };
  return page(deletedRows(data, type), filter as Filter<AnyRow>, url, (rows) => rows.map((row) => {
    const { deleted_at, deleted_by } = row;
    if (type.table !== "user_profile") return { ...view(row), deleted_at, deleted_by };
    return { id: row._id, nickname: row.nickname, status: row.status, erase_due_at: row.erase_due_at, deleted_at, deleted_by };
  }));
}

/** System Design 3.4. Content comes back unpublished; an account comes back only before its data is erased. */
export async function restore(data: Data, actor: Player, name: string, id: ObjectId, body: z.infer<typeof restoreBody>, now: Date) {
  const type = typeOf(name);
  const isPlayer = type.table === "user_profile";
  const values: Document = { ...body.values };
  const stray = Object.keys(values).filter((field) => !type.unique.includes(field));
  if (stray.length) throw invalid("ช่องนี้เปลี่ยนตอนกู้คืนไม่ได้", { fields: stray });
  if (isPlayer && values.nickname !== undefined) {
    const checked = checkNickname(values.nickname);
    if ("problem" in checked) throw invalid("ชื่อเล่นใช้ไม่ได้", { field: "nickname", problem: checked.problem });
    Object.assign(values, { nickname: checked.nickname, nickname_key: checked.key });
  }
  await orDuplicate(data.transaction(async (tx) => {
    const table = deletedRows(tx, type);
    const row = await table.findOne({ _id: id } as Filter<AnyRow>);
    if (!row || (isPlayer && row.is_guest)) throw notFound("ข้อมูลนี้");
    if (!row.deleted_at) throw conflict("wrong_status", "มีคนกู้คืนรายการนี้ไปแล้ว");
    if (isPlayer && row.erased_at) throw conflict("wrong_status", "ล้างข้อมูลส่วนบุคคลแล้ว จึงกู้คืนไม่ได้");
    for (const [field, parent] of Object.entries(type.parents)) {
      if (row[field] && !(await (tx.table(parent) as unknown as Table<AnyRow>).findOne({ _id: row[field] } as Filter<AnyRow>))) {
        throw conflict("parent_deleted", "ต้องกู้คืนรายการแม่ก่อน", { field, id: row[field] });
      }
    }
    await table.update({ _id: id, deleted_at: row.deleted_at } as Filter<AnyRow>, {
      $set: {
        ...values, deleted_at: null, deleted_by: null,
        ...(type.status ? { status: "draft" } : {}), ...(type.table === "mission" ? { current_version_id: null } : {}),
        ...(isPlayer ? { erase_due_at: null } : {}),
      },
    });
    await audit(tx, actor, now, {
      action: `${type.table}.restore`, table: type.table, id, before: { deleted_at: row.deleted_at, deleted_by: row.deleted_by },
      // Nicknames are personal data, so the log only says that one was replaced.
      after: isPlayer ? { nickname_changed: "nickname" in values } : values, reason: body.reason,
    });
  }), [...type.unique, "nickname_key"]);
  return { ok: true, id };
}
