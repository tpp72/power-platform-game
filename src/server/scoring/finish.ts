import "server-only";
import type { ObjectId } from "mongodb";
import type { Attempt, AttemptResult, PointLedger } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { ApiError } from "../http/errors.ts";
import { updateAchievements } from "./achievements.ts";
import { periodKeys } from "./periods.ts";
import { levelFor, longestStreak, passMark, starsFor } from "./score.ts";

export const RESUME_MS = 30 * 60_000;
export const isExpired = (attempt: Attempt, now: Date): boolean =>
  attempt.status === "active" && attempt.last_seen_at.getTime() + RESUME_MS <= now.getTime();

/**
 * Closes a round and hands out everything it earned, in one transaction (System Design 7.2).
 * Calling it again returns the stored round. With `expired`, open steps count as wrong.
 */
export async function finishAttempt(data: Data, userId: ObjectId, attemptId: ObjectId, now: Date, expired = false): Promise<Attempt> {
  return data.transaction(async (tx) => {
    const attempts = tx.owned("attempt", userId);
    const attempt = await attempts.findOne({ _id: attemptId });
    if (!attempt) throw new ApiError(404, "not_found", "ไม่พบรอบนี้");
    if (attempt.status === "finished") return attempt;
    // The player came back while the clean-up job was running.
    if (expired && !isExpired(attempt, now)) return attempt;
    const left = attempt.steps.filter((step) => step.is_correct === null).length;
    if (left && !expired) throw new ApiError(409, "steps_remaining", "ยังทำไม่ครบทุกขั้น", { steps_left: left });

    // One at a time: a transaction does not allow parallel operations.
    const stage = await tx.table("stage").withDeleted().findOne({ _id: attempt.stage_id });
    const rules = await tx.table("rule_version").withDeleted().findOne({ _id: attempt.rule_version_id });
    const before = await tx.owned("player_stage", userId).findOne({ stage_id: attempt.stage_id });
    if (!stage || !rules) throw new ApiError(500, "server_error", "ข้อมูลของรอบนี้ไม่ครบ");

    const steps = attempt.steps.map((step) => (step.is_correct === null ? { ...step, is_correct: false, points: 0 } : step));
    const correct = steps.filter((step) => step.is_correct).length;
    const passed = correct >= passMark(rules, stage.is_boss);
    const stars = passed ? starsFor(rules, stage.is_boss, correct) : 0;
    const gross = steps.reduce((sum, step) => sum + step.points, 0);
    const net = Math.max(0, gross - attempt.clue_cost);

    // Claim the round first: a second finish at the same time conflicts here and then finds it finished.
    const claimed = await attempts.update({ _id: attempt._id, status: "active" }, { $set: { status: "finished", finished_at: now, steps } });
    if (!claimed) throw new ApiError(409, "attempt_finished", "รอบนี้จบแล้ว");

    await tx.owned("player_stage", userId).update(
      { stage_id: stage._id },
      {
        $inc: { rounds_finished: 1 },
        $set: { passed_at: before?.passed_at ?? (passed ? now : null), best_stars: Math.max(before?.best_stars ?? 0, stars) },
        $setOnInsert: { run_completed: true },
      },
      { upsert: true },
    );

    const bonuses: AttemptResult["bonuses"] = [];
    const bonusKey = (type: string) => `user:${userId}:stage:${stage._id}:${type}`;
    const offer = async (source_type: PointLedger["source_type"], points: number) => {
      if (points > 0 && !(await tx.owned("point_ledger", userId).findOne({ source_key: bonusKey(source_type) }))) {
        bonuses.push({ source_type, points });
      }
    };
    if (passed) await offer(stage.is_boss ? "first_boss_win" : "first_pass", stage.is_boss ? rules.bonuses.first_boss_win : rules.bonuses.first_pass);
    if (stars === 3) await offer("first_three_stars", rules.bonuses.first_three_stars);

    const ledger = tx.owned("point_ledger", userId);
    const entry = { user_id: userId, world_id: stage.world_id, effective_at: now };
    if (net > 0) await ledger.insert({ ...entry, points: net, source_type: "attempt_net", source_key: `attempt:${attempt._id}:net` });
    for (const { source_type, points } of bonuses) {
      await ledger.insert({ ...entry, points, source_type: source_type as PointLedger["source_type"], source_key: bonusKey(source_type) });
    }

    const earned = net + bonuses.reduce((sum, bonus) => sum + bonus.points, 0);
    const oldTotal = (await tx.owned("user_stats", userId).findOne({}))?.total_points ?? 0;
    const total = oldTotal + earned;
    const levelBefore = levelFor(rules.levels, oldTotal).level;
    const levelAfter = levelFor(rules.levels, total).level;
    await tx.owned("user_stats", userId).update({}, { $set: { total_points: total, level: levelAfter } }, { upsert: true });
    if (earned > 0) await addToRankings(tx, userId, stage.world_id, earned, now);

    const summary: AttemptResult = {
      passed, correct_count: correct, best_streak: longestStreak(steps), stars, gross_points: gross,
      clue_cost: attempt.clue_cost, net_points: net, bonuses, expired, total_points: total,
      level_before: levelBefore, level_after: levelAfter, achievements: [],
    };
    // best_streak and no_purchase_passes read this round, so it is stored before they are counted.
    await attempts.update({ _id: attempt._id }, { $set: { result: summary } });
    const achievements = await updateAchievements(
      tx, userId, ["stages_passed", "bosses_won", "three_star_stages", "best_streak", "no_purchase_passes"], now,
    );
    return (await attempts.update({ _id: attempt._id }, { $set: { "result.achievements": achievements } }))!;
  });
}

/** Adds points to the week, month and all-time rows, both overall and for the world. */
async function addToRankings(tx: Data, userId: ObjectId, worldId: ObjectId, points: number, now: Date): Promise<void> {
  for (const [period_type, period_key] of Object.entries(periodKeys(now))) {
    for (const world_id of [null, worldId]) {
      await tx.owned("leaderboard_score", userId).update(
        { period_type: period_type as "week" | "month" | "all", period_key, world_id },
        { $inc: { points }, $set: { reached_at: now } },
        { upsert: true },
      );
    }
  }
}
