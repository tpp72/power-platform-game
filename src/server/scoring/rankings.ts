import "server-only";
import type { ObjectId } from "mongodb";
import type { Data } from "../data/table.ts";
import { periodKeys, periodRanges } from "./periods.ts";

/** Recounts one player's ranking rows for the periods that hold `at`, from the ledger. */
export async function rebuildRankings(tx: Data, userId: ObjectId, worldId: ObjectId | null, at: Date): Promise<void> {
  const keys = periodKeys(at);
  const ranges = periodRanges(at);
  for (const period_type of ["week", "month", "all"] as const) {
    const range = period_type === "all" ? null : ranges[period_type];
    for (const world_id of worldId ? [null, worldId] : [null]) {
      const [sum] = await tx.owned("point_ledger", userId).aggregate<{ points: number; last: Date }>(
        { ...(range ? { effective_at: { $gte: range.from, $lt: range.to } } : {}), ...(world_id ? { world_id } : {}) },
        [{ $group: { _id: null, points: { $sum: "$points" }, last: { $max: "$effective_at" } } }],
      );
      const rows = tx.owned("leaderboard_score", userId);
      const key = { period_type, period_key: keys[period_type], world_id };
      const old = await rows.findOne(key);
      const points = Math.max(0, sum?.points ?? 0);
      // Losing points does not change when the player got there; gaining them does.
      const reached_at = old && points <= old.points ? old.reached_at : (sum?.last ?? at);
      await rows.update(key, { $set: { points, reached_at } }, { upsert: true });
    }
  }
}
