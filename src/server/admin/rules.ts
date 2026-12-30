import "server-only";
import type { Filter } from "mongodb";
import { z } from "zod";
import type { Player } from "../auth/player.ts";
import type { AuditLog } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { currentRules } from "../game/stages.ts";
import { invalid } from "../http/errors.ts";

import { audit, between, idParam, page, reasonField, timeField, timeParam, view } from "./common.ts";
import { orDuplicate } from "./content.ts";

const amount = z.int().min(0).max(100_000);
const correct = z.int().min(1).max(15);
export const rulesBody = z.strictObject({
  reason: reasonField,
  /** Left out: from now on. */
  active_from: timeField.optional(),
  points: z.strictObject({ easy: amount, medium: amount, hard: amount, round_quarters: z.array(z.int().min(0).max(40)).min(1).max(10) }),
  bonuses: z.strictObject({ first_pass: amount, first_three_stars: amount, first_boss_win: amount }),
  clue_prices: z.record(z.string().regex(/^(\d{1,2}|boss)$/), amount).refine((p) => ["1", "2", "3", "4", "5", "boss"].every((k) => k in p), "ต้องมีราคาครบทุกด่าน"),
  pass_rules: z.strictObject({ normal: correct, boss: correct }),
  star_rules: z.strictObject({ thresholds: z.array(correct).length(3).refine((t) => t[0]! < t[1]! && t[1]! < t[2]!, "เกณฑ์ดาวต้องเพิ่มขึ้น") }),
  levels: z.array(z.strictObject({
    level: z.int().min(1).max(100), name: z.string().trim().min(1).max(60), min_points: z.int().min(0).max(100_000_000), perk: z.string().max(200).nullable(),
  })).min(1).max(100).refine(
    (levels) => levels.every((l, i) => l.level === i + 1 && (i === 0 ? l.min_points === 0 : l.min_points > levels[i - 1]!.min_points)),
    "Level ต้องเรียงจาก 1 เริ่มที่ 0 แต้ม และแต้มเพิ่มขึ้นทุกขั้น",
  ),
});

export async function listRules(data: Data, now: Date) {
  const [current, all] = [await currentRules(data, now), await data.table("rule_version").find({}, { sort: { version_no: -1 }, limit: 50 })];
  return { current_id: current._id, items: all.map(view) };
}

/** Always a new version. Rounds already started keep the rules they began with. */
export async function addRules(data: Data, actor: Player, body: z.infer<typeof rulesBody>, now: Date) {
  const { reason, active_from = now, ...rules } = body;
  if (active_from < now) throw invalid("เวลาเริ่มใช้ต้องไม่ย้อนหลัง");
  return orDuplicate(data.transaction(async (tx) => {
    const [last] = await tx.table("rule_version").withDeleted().find({}, { sort: { version_no: -1 }, limit: 1 });
    const row = await tx.table("rule_version").insert({ version_no: (last?.version_no ?? 0) + 1, ...rules, active_from });
    const { version_no, points, bonuses, clue_prices, pass_rules, star_rules, levels } = await currentRules(tx, now);
    await audit(tx, actor, now, {
      action: "rules.create", table: "rule_version", id: row._id,
      before: { version_no, points, bonuses, clue_prices, pass_rules, star_rules, levels }, after: { version_no: row.version_no, active_from, ...rules }, reason,
    });
    return view(row);
  }), ["version_no"]);
}

export function listAudit(data: Data, url: URL) {
  const [actor, target, at] = [idParam(url, "actor_id"), idParam(url, "target_id"), between(timeParam(url, "from"), timeParam(url, "to"))];
  const action = url.searchParams.get("action");
  if (action && !/^[a-z_.]{1,80}$/.test(action)) throw invalid("action ไม่ถูกต้อง");
  const filter: Filter<AuditLog> = {
    ...(actor ? { actor_id: actor } : {}), ...(target ? { "target.id": target } : {}), ...(at ? { at } : {}),
    // "mission" finds every kind of change to missions.
    ...(action ? { action: { $regex: `^${action.replaceAll(".", "\\.")}` } } : {}),
  };
  return page(data.table("audit_log"), filter, url, (rows) => rows.map(view));
}
