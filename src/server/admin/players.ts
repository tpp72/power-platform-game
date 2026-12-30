import "server-only";
import type { Filter, ObjectId } from "mongodb";
import { z } from "zod";
import type { Player } from "../auth/player.ts";
import { emailsOf, findByEmail } from "../data/accounts.ts";
import type { UserProfile } from "../data/rows.ts";
import { isDuplicate, type Data } from "../data/table.ts";
import { currentRules } from "../game/stages.ts";
import { conflict, invalid, notFound } from "../http/errors.ts";
import { rebuildRankings } from "../scoring/rankings.ts";
import { levelFor } from "../scoring/score.ts";
import { audit, choiceParam, idField, page, reasonField, view } from "./common.ts";
import { answerSpeed } from "./reports.ts";

const summary = (row: UserProfile) => ({
  id: row._id, nickname: row.nickname, avatar: row.avatar, role: row.role, status: row.status, is_guest: row.is_guest,
  email_verified: row.email_verified, created_at: row.created_at,
});

export async function listPlayers(data: Data, url: URL) {
  const [status, role] = [choiceParam(url, "status", ["active", "suspended"]), choiceParam(url, "role", ["player", "editor", "admin"])];
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 200);
  const filter: Filter<UserProfile> = { ...(status ? { status } : {}), ...(role ? { role } : {}) };
  // An email must match in full, so the page cannot be used to browse addresses.
  if (q.includes("@")) filter.auth_user_id = (await findByEmail(data, q)) ?? "";
  else if (q) filter.nickname_key = { $regex: `^${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` };
  return page(data.table("user_profile"), filter, url, (rows) => rows.map(summary));
}

async function load(data: Data, id: ObjectId): Promise<UserProfile> {
  const row = await data.table("user_profile").findOne({ _id: id });
  if (!row) throw notFound("ผู้เล่นนี้");
  return row;
}

export async function getPlayer(data: Data, id: ObjectId) {
  const profile = await load(data, id);
  const [emails, stats, ledger, claims, speed, history] = await Promise.all([
    profile.is_guest ? new Map<string, string>() : emailsOf(data, [profile.auth_user_id]),
    data.owned("user_stats", id).findOne({}),
    data.owned("point_ledger", id).find({}, { sort: { effective_at: -1, _id: -1 }, limit: 50 }),
    data.owned("reward_claim", id).find({}, { sort: { claimed_at: -1 } }),
    answerSpeed(data, id),
    data.table("audit_log").find({ "target.id": id }, { sort: { at: -1 }, limit: 20 }),
  ]);
  return {
    ...summary(profile), email: emails.get(profile.auth_user_id) ?? null, total_points: stats?.total_points ?? 0, level: stats?.level ?? 1,
    ledger: ledger.map(view), claims: claims.map(view), answer_speed: speed, history: history.map(view),
  };
}

export const statusBody = z.strictObject({ status: z.enum(["active", "suspended"]), reason: reasonField });
export const roleBody = z.strictObject({ role: z.enum(["player", "editor", "admin"]), reason: reasonField });

export async function setPlayer(data: Data, actor: Player, id: ObjectId, change: { status?: "active" | "suspended"; role?: UserProfile["role"] }, reason: string, now: Date) {
  // Nobody can lock themselves out, so at least one Admin always remains.
  if (id.equals(actor.id)) throw conflict("own_work", "เปลี่ยนสถานะหรือสิทธิ์ของตนเองไม่ได้");
  const [field] = Object.keys(change) as ("status" | "role")[];
  return data.transaction(async (tx) => {
    const old = await load(tx, id);
    if (change.role && change.role !== "player" && (old.is_guest || !old.email_verified)) throw invalid("ต้องเป็นสมาชิกที่ยืนยันอีเมลแล้ว");
    if (change.status === "suspended" && old.role !== "player") throw conflict("wrong_status", "ถอดสิทธิ์ทีมงานก่อนระงับ");
    // Two Admins removing each other at once would leave none: the shared lock lets only the first one through.
    if (change.role && old.role === "admin") {
      await tx.table("user_profile").update({ _id: actor.id }, { $set: {} });
      if ((await load(tx, actor.id)).role !== "admin") throw conflict("stale", "สิทธิ์ของคุณเพิ่งเปลี่ยน");
    }
    const row = (await tx.table("user_profile").update({ _id: id }, { $set: change }))!;
    await audit(tx, actor, now, {
      action: `player.${field}`, table: "user_profile", id, before: { [field!]: old[field!] }, after: change, reason,
    });
    return summary(row);
  });
}

export const listStaff = async (data: Data) => ({
  items: (await data.table("user_profile").find({ role: { $in: ["editor", "admin"] } }, { sort: { created_at: 1 } })).map(summary),
});

export const adjustBody = z.strictObject({
  /** Made by the page once per form, so pressing twice adjusts once. */
  request_id: z.uuid(),
  user_id: idField, points: z.int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "ต้องไม่เป็น 0"), reason: reasonField,
  /** The entry being corrected: the change then counts in the week and month of that entry. */
  entry_id: idField.optional(),
});

/** Adds a ledger entry; nothing already in the ledger changes. System Design 7.3. */
export async function adjustPoints(data: Data, actor: Player, body: z.infer<typeof adjustBody>, now: Date) {
  // Pressed twice at the same moment: the second one then finds the entry of the first.
  return adjustOnce(data, actor, body, now).catch((error: unknown) => (isDuplicate(error) ? adjustOnce(data, actor, body, now) : Promise.reject(error)));
}
async function adjustOnce(data: Data, actor: Player, body: z.infer<typeof adjustBody>, now: Date) {
  const source_key = `adjust:${body.request_id}`;
  return data.transaction(async (tx) => {
    const profile = await load(tx, body.user_id);
    if (profile.is_guest) throw invalid("ปรับแต้มของ Guest ไม่ได้");
    const ledger = tx.owned("point_ledger", body.user_id);
    const done = await tx.table("point_ledger").findOne({ source_key });
    if (done && !(done.user_id.equals(body.user_id) && done.points === body.points)) throw conflict("duplicate", "request_id นี้ใช้กับการปรับแต้มอื่นแล้ว", { fields: ["request_id"] });
    const stats = await tx.owned("user_stats", body.user_id).findOne({});
    if (done) return { entry: view(done), total_points: stats?.total_points ?? 0, level: stats?.level ?? 1 };
    const original = body.entry_id ? await ledger.findOne({ _id: body.entry_id }) : null;
    if (body.entry_id && !original) throw notFound("รายการแต้มเดิม");
    const total = (stats?.total_points ?? 0) + body.points;
    if (total < 0) throw invalid("หักเกินแต้มที่มี", { total_points: stats?.total_points ?? 0 });

    const at = original?.effective_at ?? now;
    const world_id = original?.world_id ?? null;
    // The stats row first: a round finishing at the same time then conflicts and one of them retries.
    const { level } = levelFor((await currentRules(tx, now)).levels, total);
    await tx.owned("user_stats", body.user_id).update({}, { $set: { total_points: total, level } }, { upsert: true });
    const entry = await ledger.insert({ user_id: body.user_id, world_id, points: body.points, source_type: "admin_adjustment", source_key, effective_at: at });
    await rebuildRankings(tx, body.user_id, world_id, at);
    await audit(tx, actor, now, {
      action: "points.adjust", table: "point_ledger", id: entry._id, before: { total_points: stats?.total_points ?? 0 },
      after: { user_id: body.user_id, points: body.points, total_points: total, entry_id: body.entry_id ?? null }, reason: body.reason,
    });
    return { entry: view(entry), total_points: total, level };
  });
}
