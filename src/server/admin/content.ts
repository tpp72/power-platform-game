import "server-only";
import { ObjectId, type Document, type Filter } from "mongodb";
import { z } from "zod";
import type { Player } from "../auth/player.ts";
import type { Base, SceneVersion, TableName } from "../data/rows.ts";
import { isDuplicate, type Data, type Table } from "../data/table.ts";
import { CLUES_PER_STAGE } from "../game/stages.ts";
import { ApiError, conflict, invalid, notFound } from "../http/errors.ts";
import { parseWith } from "../http/route.ts";
import { safeObject } from "../http/safe-json.ts";
import { audit, choiceParam, idField, idParam, needAdmin, page, pick, view } from "./common.ts";

/** Rows of any content type. Each type's own schema has checked the fields before they get here. */
type AnyRow = Base & Document;
interface ContentType {
  table: TableName;
  admin?: true;
  /** Has draft, published and retired. */
  status: boolean;
  body: z.ZodObject;
  /** Fields that name a parent row. */
  parents: Record<string, TableName>;
  filters?: string[];
  /** Fields that must be free among live rows, for the restore page. */
  unique: string[];
  /** Fields fixed from the first publication on. */
  frozen?: string[];
  /** Only drafts may be edited. */
  draftOnly?: true;
  check?(tx: Data, row: AnyRow): Promise<void>;
  beforePublish?(tx: Data, row: AnyRow): Promise<void>;
  beforeDelete?(tx: Data, row: AnyRow): Promise<void>;
}

const name = z.string().trim().min(1).max(120);
const order = z.int().min(1).max(1000);
const key = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const point = z.number().min(-100_000).max(100_000);
const refuse = (message: string) => conflict("in_use", message);

/** A cutscene or scene replaces the one it follows, because only one may be published at a time. */
async function retireCurrent(tx: Data, table: TableName, filter: Document): Promise<void> {
  await (tx.table(table) as unknown as Table<AnyRow>).updateMany({ ...filter, status: "published" } as Filter<AnyRow>, { $set: { status: "retired" } });
}

/** Requirement ADM-11: three clues, each hidden once, and two or three empty objects. */
export function sceneProblems(scene: Pick<SceneVersion, "objects" | "clue_binding" | "spawn_sets">): string[] {
  const problems: string[] = [];
  const ids = scene.objects.map((object) => object.id);
  if (new Set(ids).size !== ids.length) problems.push("รหัสของในฉากซ้ำกัน");
  const bound = Object.entries(scene.clue_binding);
  if (bound.some(([id]) => !ids.includes(id))) problems.push("ผูกคำใบ้กับของที่ไม่มีในฉาก");
  if (bound.map(([, slot]) => slot).sort().join() !== "1,2,3") problems.push("ต้องซ่อนคำใบ้ช่อง 1, 2 และ 3 ช่องละ 1 ชิ้น");
  const decoys = ids.filter((id) => !Object.hasOwn(scene.clue_binding, id)).length;
  if (decoys < 2 || decoys > 3) problems.push(`ต้องมีของหลอก 2 ถึง 3 ชิ้น แต่มี ${decoys}`);
  if (scene.spawn_sets.length !== CLUES_PER_STAGE) problems.push("ต้องมีอุปสรรค 3 ชุด");
  return problems;
}

const achievementTiers = ["bronze", "silver", "gold"] as const;

export const CONTENT: Record<string, ContentType> = {
  worlds: {
    table: "world", status: false, parents: {}, unique: ["code", "order_no"],
    body: z.strictObject({ code: z.string().regex(/^[a-z0-9-]{1,40}$/), name, order_no: order }),
    async beforeDelete(tx, row) {
      if (await tx.table("stage").findOne({ world_id: row._id })) throw refuse("โลกนี้ยังมีด่านอยู่");
    },
  },
  stages: {
    table: "stage", status: false, parents: { world_id: "world" }, filters: ["world_id"], unique: ["order_no"],
    body: z.strictObject({ world_id: idField, order_no: order, is_boss: z.boolean(), step_count: z.int().min(1).max(15) }),
    async check(tx, row) {
      const old = await tx.table("stage").findOne({ _id: row._id });
      if (!old || (old.step_count === row.step_count && old.is_boss === row.is_boss && old.world_id.equals(row.world_id))) return;
      const used = (await tx.table("mission").findOne({ stage_id: row._id, current_version_id: { $ne: null } }))
        || (await tx.table("attempt").withDeleted().findOne({ stage_id: row._id }));
      if (used) throw refuse("ด่านนี้มีภารกิจที่เผยแพร่หรือมีคนเล่นแล้ว เปลี่ยนได้เฉพาะลำดับ");
    },
    async beforeDelete(tx, row) {
      const played = (await tx.table("attempt").withDeleted().findOne({ stage_id: row._id }))
        || (await tx.table("stage_run").withDeleted().findOne({ stage_id: row._id }));
      if (played) throw refuse("ด่านนี้มีผลการเล่นแล้ว จึงลบไม่ได้");
    },
  },
  clues: {
    table: "clue", status: false, parents: { stage_id: "stage" }, filters: ["stage_id"], unique: ["slot_no"],
    body: z.strictObject({ stage_id: idField, slot_no: z.int().min(1).max(3), body: z.string().trim().min(1).max(2000) }),
    frozen: ["stage_id", "slot_no"],
    async beforeDelete(tx, row) {
      if (await tx.table("player_clue").withDeleted().findOne({ clue_id: row._id })) throw refuse("มีผู้เล่นได้คำใบ้ใบนี้แล้ว แก้ข้อความแทนการลบ");
      if (await tx.table("scene_version").findOne({ stage_id: row.stage_id, status: "published" })) throw refuse("ฉากที่เผยแพร่อยู่ใช้คำใบ้ใบนี้");
    },
  },
  scenes: {
    table: "scene_version", status: true, parents: { stage_id: "stage" }, filters: ["stage_id"], unique: ["version_no"], draftOnly: true,
    frozen: ["stage_id"],
    body: z.strictObject({
      stage_id: idField, map_file: z.string().min(1).max(500).regex(/^(\/(?!\/)|https:\/\/)[^\s\\]+$/, "ต้องเป็นเส้นทางในเว็บหรือลิงก์ https"),
      objects: z.array(z.strictObject({ id: key, x: point, y: point, kind: z.string().min(1).max(60).optional() })).max(20),
      clue_binding: z.record(key, z.int().min(1).max(3)), spawn_sets: z.array(safeObject).max(3),
    }),
    async beforePublish(tx, row) {
      const problems = sceneProblems(row as unknown as SceneVersion);
      if ((await tx.table("clue").count({ stage_id: row.stage_id })) !== CLUES_PER_STAGE) problems.push("ด่านนี้ยังมีคำใบ้ไม่ครบ 3 ใบ");
      if (problems.length) throw new ApiError(422, "content_invalid", "ฉากยังไม่พร้อมเผยแพร่", { problems });
      await retireCurrent(tx, "scene_version", { stage_id: row.stage_id });
    },
  },
  cutscenes: {
    table: "cutscene", status: true, parents: { stage_id: "stage" }, filters: ["stage_id"], unique: [], frozen: ["stage_id", "moment", "condition"],
    body: z.strictObject({
      stage_id: idField, moment: z.enum(["intro", "after_step_5", "after_step_10", "ending"]),
      condition: z.enum(["always", "advantage", "disadvantage", "passed", "failed"]),
      frames: z.array(z.union([z.string().max(500), safeObject])).max(60), lines: z.array(z.union([z.string().max(500), safeObject])).max(60),
    }),
    async check(tx, row) {
      if (!(await tx.table("stage").findOne({ _id: row.stage_id, is_boss: true }))) throw invalid("Cutscene ใช้ได้เฉพาะด่านบอส");
    },
    beforePublish: (tx, row) => retireCurrent(tx, "cutscene", { stage_id: row.stage_id, moment: row.moment, condition: row.condition }),
  },
  "mascot-lines": {
    table: "mascot_line", status: true, parents: {}, unique: [],
    body: z.strictObject({ moment: z.string().trim().min(1).max(60), mood: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(300) }),
  },
  badges: {
    table: "badge", admin: true, status: true, parents: {}, unique: ["name"],
    body: z.strictObject({ name, description: z.string().trim().min(1).max(500), image_file: z.string().max(500).nullable() }),
    async beforeDelete(tx, row) {
      const used = (await tx.table("achievement").findOne({ $or: achievementTiers.map((tier) => ({ [`${tier}_badge_id`]: row._id })) }))
        || (await tx.table("reward_tier").findOne({ badge_id: row._id }));
      if (used) throw refuse("มี Achievement หรือรางวัลที่ใช้ Badge นี้อยู่");
    },
  },
  achievements: {
    table: "achievement", admin: true, status: true, unique: [], frozen: ["metric"],
    parents: { bronze_badge_id: "badge", silver_badge_id: "badge", gold_badge_id: "badge" },
    body: z.strictObject({
      name, metric: z.enum(["stages_passed", "bosses_won", "three_star_stages", "clues_found", "best_streak", "no_purchase_passes"]),
      bronze_target: z.int().min(1).max(100_000), silver_target: z.int().min(1).max(100_000), gold_target: z.int().min(1).max(100_000),
      bronze_badge_id: idField, silver_badge_id: idField, gold_badge_id: idField,
    }),
    async check(_tx, row) {
      if (!(row.bronze_target < row.silver_target && row.silver_target < row.gold_target)) throw invalid("เป้าหมายต้องเพิ่มขึ้นตามขั้น");
    },
  },
};

const STATUSES = ["draft", "published", "retired"] as const;

function typeOf(actor: Player, resource: string): ContentType {
  const type = Object.hasOwn(CONTENT, resource) ? CONTENT[resource] : undefined;
  if (!type) throw notFound("ข้อมูลชนิดนี้");
  if (type.admin) needAdmin(actor);
  return type;
}
const rows = (data: Data, type: ContentType) => data.table(type.table) as unknown as Table<AnyRow>;
const byId = (id: ObjectId) => ({ _id: id }) as Filter<AnyRow>;
async function load(data: Data, type: ContentType, id: ObjectId): Promise<AnyRow> {
  const row = await rows(data, type).findOne(byId(id));
  if (!row) throw notFound("ข้อมูลนี้");
  return row;
}
async function checkParents(tx: Data, type: ContentType, row: Document): Promise<void> {
  for (const [field, table] of Object.entries(type.parents)) {
    if (row[field] && !(await (tx.table(table) as unknown as Table<AnyRow>).findOne(byId(row[field])))) throw invalid(`${field} ไม่มีอยู่หรือถูกลบแล้ว`);
  }
}
/** MongoDB's unique indexes are the last word; this turns their refusal into an answer. */
export async function orDuplicate<T>(work: Promise<T>, fields: string[]): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const used = Object.keys((error as { keyPattern?: object }).keyPattern ?? {}).filter((field) => fields.includes(field));
    throw conflict("duplicate", "มีค่านี้อยู่แล้ว", { fields: used.length ? used : fields });
  }
}

export function listContent(data: Data, actor: Player, resource: string, url: URL) {
  const type = typeOf(actor, resource);
  const status = type.status ? choiceParam(url, "status", STATUSES) : null;
  const filter: Document = { ...(status ? { status } : {}) };
  for (const field of type.filters ?? []) {
    const id = idParam(url, field);
    if (id) filter[field] = id;
  }
  return page(rows(data, type), filter as Filter<AnyRow>, url, (found) => found.map(view));
}
export const getContent = async (data: Data, actor: Player, resource: string, id: ObjectId) =>
  view(await load(data, typeOf(actor, resource), id));

export async function createContent(data: Data, actor: Player, resource: string, json: unknown, now: Date) {
  const type = typeOf(actor, resource);
  const fields: Document = parseWith(type.body, json);
  const row = await orDuplicate(data.transaction(async (tx) => {
    await checkParents(tx, type, fields);
    const _id = new ObjectId();
    await type.check?.(tx, { _id, ...fields } as AnyRow);
    if (resource === "scenes") {
      const [last] = await tx.table("scene_version").withDeleted().find({ stage_id: fields.stage_id }, { sort: { version_no: -1 }, limit: 1 });
      fields.version_no = (last?.version_no ?? 0) + 1;
    }
    const added = await rows(tx, type).insert({ _id, ...fields, ...(type.status ? { status: "draft" } : {}) });
    await audit(tx, actor, now, { action: `${type.table}.create`, table: type.table, id: _id, after: fields });
    return added;
  }), type.unique);
  return view(row);
}

export async function editContent(data: Data, actor: Player, resource: string, id: ObjectId, json: unknown, now: Date) {
  const type = typeOf(actor, resource);
  const change: Document = parseWith(type.body.partial(), json);
  if (!Object.keys(change).length) throw invalid("ไม่มีข้อมูลที่จะแก้");
  const row = await orDuplicate(data.transaction(async (tx) => {
    const old = await load(tx, type, id);
    if (old.status === "retired" || (type.draftOnly && old.status !== "draft")) {
      throw conflict("wrong_status", type.draftOnly ? "แก้ได้เฉพาะร่าง สร้างเวอร์ชันใหม่แทน" : "รายการนี้เลิกใช้แล้ว");
    }
    const changed = Object.keys(change).filter((field) => String(change[field]) !== String(old[field]));
    const fixed = type.frozen?.filter((field) => changed.includes(field) && old.status !== "draft");
    if (fixed?.length) throw conflict("wrong_status", "เปลี่ยนช่องนี้ไม่ได้แล้ว", { fields: fixed });
    await checkParents(tx, type, change);
    await type.check?.(tx, { ...old, ...change });
    const updated = await rows(tx, type).update(byId(id), { $set: change });
    await audit(tx, actor, now, { action: `${type.table}.edit`, table: type.table, id, before: pick(old, change), after: change });
    return updated!;
  }), type.unique);
  return view(row);
}

export async function publishContent(data: Data, actor: Player, resource: string, id: ObjectId, now: Date) {
  const type = typeOf(actor, resource);
  if (!type.status) throw notFound("คำสั่งนี้");
  return view(await orDuplicate(data.transaction(async (tx) => {
    const old = await load(tx, type, id);
    if (old.status === "published") return old;
    await checkParents(tx, type, old);
    await type.beforePublish?.(tx, old);
    const row = await rows(tx, type).update(byId(id), { $set: { status: "published" } });
    await audit(tx, actor, now, { action: `${type.table}.publish`, table: type.table, id, before: { status: old.status }, after: { status: "published" } });
    return row!;
  }), ["status"]));
}

export async function retireContent(data: Data, actor: Player, resource: string, id: ObjectId, reason: string, now: Date) {
  const type = typeOf(actor, resource);
  if (!type.status) throw notFound("คำสั่งนี้");
  return data.transaction(async (tx) => {
    const old = await load(tx, type, id);
    if (old.status !== "published") throw conflict("wrong_status", "รายการนี้ไม่ได้เผยแพร่อยู่");
    const row = await rows(tx, type).update(byId(id), { $set: { status: "retired" } });
    await audit(tx, actor, now, { action: `${type.table}.retire`, table: type.table, id, before: { status: "published" }, after: { status: "retired" }, reason });
    return view(row!);
  });
}

export async function deleteContent(data: Data, actor: Player, resource: string, id: ObjectId, reason: string, now: Date) {
  const type = typeOf(actor, resource);
  await data.transaction(async (tx) => {
    const old = await load(tx, type, id);
    if (old.status === "published") throw conflict("wrong_status", "ต้องเลิกใช้ก่อนลบ");
    await type.beforeDelete?.(tx, old);
    await rows(tx, type).update(byId(id), { $set: { deleted_at: now, deleted_by: actor.id } });
    await audit(tx, actor, now, { action: `${type.table}.delete`, table: type.table, id, reason });
  });
  return { ok: true };
}
