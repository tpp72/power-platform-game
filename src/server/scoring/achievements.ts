import "server-only";
import type { ObjectId } from "mongodb";
import type { Achievement, Metric, Tier } from "../data/rows.ts";
import type { Data } from "../data/table.ts";

export const TIERS = ["bronze", "silver", "gold"] as const;
export const tierTarget = (row: Achievement, tier: Tier): number => row[`${tier}_target`];
export const tierBadge = (row: Achievement, tier: Tier): ObjectId => row[`${tier}_badge_id`];

/** Counts one metric from the player's own history. System Design 7.5. */
async function measure(tx: Data, userId: ObjectId, metric: Metric): Promise<number> {
  if (metric === "clues_found") return tx.owned("player_clue", userId).count({ source: "found" });
  if (metric === "best_streak") {
    const [best] = await tx.owned("attempt", userId).find(
      { status: "finished" }, { sort: { "result.best_streak": -1 }, limit: 1, projection: { "result.best_streak": 1 } },
    );
    return best?.result?.best_streak ?? 0;
  }
  const passed = await tx.owned("player_stage", userId).find({ passed_at: { $ne: null } });
  const stages = await tx.table("stage").withDeleted().find({ _id: { $in: passed.map((row) => row.stage_id) } });
  const bossIds = new Set(stages.filter((stage) => stage.is_boss).map((stage) => stage._id.toHexString()));
  const normal = passed.filter((row) => !bossIds.has(row.stage_id.toHexString()));
  if (metric === "bosses_won") return passed.length - normal.length;
  if (metric === "stages_passed") return normal.length;
  if (metric === "three_star_stages") return normal.filter((row) => row.best_stars === 3).length;

  // no_purchase_passes: no clue of the stage was bought up to and including the first round that passed.
  const attempts = await tx.owned("attempt", userId).find(
    { status: "finished", stage_id: { $in: normal.map((row) => row.stage_id) } },
    { sort: { round_no: 1 }, projection: { stage_id: 1, clue_cost: 1, "result.passed": 1 } },
  );
  const bought = await tx.owned("player_clue", userId).find({ source: "bought" });
  const clues = await tx.table("clue").withDeleted().find({ _id: { $in: bought.map((row) => row.clue_id) } });
  const boughtIn = new Set(clues.map((clue) => clue.stage_id.toHexString()));
  return normal.filter(({ stage_id }) =>
    !boughtIn.has(stage_id.toHexString())
    && attempts.find((row) => row.stage_id.equals(stage_id) && row.result?.passed)?.clue_cost === 0).length;
}

export interface Unlocked { achievement_id: ObjectId; tier: Tier; badge_id: ObjectId }

/** Updates progress and hands out badges. Runs inside the transaction of the event that caused it. */
export async function updateAchievements(tx: Data, userId: ObjectId, metrics: Metric[], now: Date): Promise<Unlocked[]> {
  const unlocked: Unlocked[] = [];
  const values = new Map<Metric, number>();
  for (const achievement of await tx.table("achievement").find({ status: "published", metric: { $in: metrics } })) {
    const { metric } = achievement;
    if (!values.has(metric)) values.set(metric, await measure(tx, userId, metric));
    const mine = tx.owned("user_achievement", userId);
    const before = await mine.findOne({ achievement_id: achievement._id });
    const progress = Math.max(values.get(metric)!, before?.progress ?? 0);
    const reached = TIERS.filter((tier) => progress >= tierTarget(achievement, tier));
    const had = before?.tier ? TIERS.indexOf(before.tier) + 1 : 0; // a tier once reached is never taken back
    if (before && progress === before.progress && reached.length <= had) continue;
    await mine.update(
      { achievement_id: achievement._id },
      { $set: { progress, tier: TIERS[Math.max(reached.length, had) - 1] ?? null } },
      { upsert: true },
    );
    for (const tier of reached.slice(had)) {
      const badge_id = tierBadge(achievement, tier);
      await giveBadge(tx, userId, badge_id, "achievement", now);
      unlocked.push({ achievement_id: achievement._id, tier, badge_id });
    }
  }
  return unlocked;
}

export async function giveBadge(tx: Data, userId: ObjectId, badgeId: ObjectId, source: "achievement" | "reward", now: Date): Promise<void> {
  const badges = tx.owned("user_badge", userId);
  if (await badges.withDeleted().findOne({ badge_id: badgeId })) return;
  await badges.insert({ user_id: userId, badge_id: badgeId, source, display_slot: null, received_at: now });
}
