import "server-only";
import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import type { Player } from "../auth/player.ts";
import type { Base, TableName } from "../data/rows.ts";
import type { Data, Table } from "../data/table.ts";
import { forbidden, invalid } from "../http/errors.ts";

export const idField = z.string().regex(/^[0-9a-f]{24}$/i, "รหัสไม่ถูกต้อง").transform((value) => new ObjectId(value));
export const timeField = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
export const reasonField = z.string().trim().min(3, "ต้องใส่เหตุผล").max(500);
export const reasonBody = z.strictObject({ reason: reasonField });

export function needAdmin(player: Player): void {
  if (player.profile.role !== "admin") throw forbidden("forbidden", "เฉพาะ Admin เท่านั้น");
}

export interface AuditEntry {
  action: string; table: TableName | "user"; id: ObjectId | null; before?: unknown; after?: unknown; reason?: string | null;
}
/** Every change made in the back office goes through here, inside the same transaction as the change. */
export async function audit(tx: Data, actor: Player, now: Date, entry: AuditEntry): Promise<void> {
  await tx.table("audit_log").insert({
    actor_id: actor.id, action: entry.action, target: { collection: entry.table, id: entry.id },
    old_value: entry.before ?? null, new_value: entry.after ?? null, reason: entry.reason ?? null, at: now,
  });
}
/** The old values of the fields a change touches. */
export const pick = (row: object, change: object): Record<string, unknown> =>
  Object.fromEntries(Object.keys(change).map((key) => [key, (row as Record<string, unknown>)[key] ?? null]));

/** Renames `_id` and leaves out bookkeeping. Ids and dates become text when the answer is written as JSON. */
export function view<T extends Base>(row: T): Omit<T, "_id" | "deleted_at" | "deleted_by"> & { id: ObjectId } {
  const { _id, ...rest } = row as T & { deleted_at?: unknown; deleted_by?: unknown };
  delete rest.deleted_at;
  delete rest.deleted_by;
  return { id: _id, ...rest } as never;
}

const PAGE = 50;
/** One page, newest first. The cursor is the last id shown. */
export async function page<T extends Base, V>(
  table: Table<T>, filter: Filter<T>, url: URL, show: (rows: T[]) => Promise<V[]> | V[],
): Promise<{ items: V[]; next_cursor: string | null }> {
  const cursor = idParam(url, "cursor");
  const rows = await table.find(
    (cursor ? { $and: [filter, { _id: { $lt: cursor } }] } : filter) as Filter<T>, { sort: { _id: -1 }, limit: PAGE + 1 },
  );
  const shown = rows.slice(0, PAGE);
  return { items: await show(shown), next_cursor: rows.length > PAGE ? shown.at(-1)!._id.toHexString() : null };
}

// ---- Query string: always checked text, never an object ----
export function idParam(url: URL, name: string): ObjectId | null {
  const value = url.searchParams.get(name);
  if (!value) return null;
  if (!/^[0-9a-f]{24}$/i.test(value)) throw invalid(`${name} ไม่ถูกต้อง`);
  return new ObjectId(value);
}
export function choiceParam<T extends string>(url: URL, name: string, choices: readonly T[]): T | null {
  const value = url.searchParams.get(name);
  if (!value) return null;
  if (!choices.includes(value as T)) throw invalid(`${name} ต้องเป็น ${choices.join(", ")}`);
  return value as T;
}
export function timeParam(url: URL, name: string): Date | null {
  const value = url.searchParams.get(name);
  if (!value) return null;
  const parsed = timeField.safeParse(value);
  if (!parsed.success) throw invalid(`${name} ต้องเป็นเวลาแบบ ISO 8601`);
  return parsed.data;
}
/** A date filter for the given range, or nothing when neither end is set. */
export function between(from: Date | null, to: Date | null): { $gte?: Date; $lt?: Date } | null {
  return from || to ? { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) } : null;
}
