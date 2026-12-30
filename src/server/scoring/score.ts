import "server-only";
import type { Difficulty, Level, RuleVersion } from "../data/rows.ts";

const MAX_STREAK_BONUS = 5;

export interface StepScore {
  difficulty: Difficulty; timeLimitMs: number; remainingMs: number;
  /** Correct answers in a row just before this one. */
  streakBefore: number; roundNo: number;
}

/** System Design 7.1, in whole numbers only: floor(b × (20T + 10R + 2TS) × M / 80T). */
export function stepPoints(rules: Pick<RuleVersion, "points">, step: StepScore): number {
  const b = rules.points[step.difficulty];
  const t = Math.trunc(step.timeLimitMs);
  const r = Math.min(Math.max(Math.trunc(step.remainingMs), 0), t);
  const s = Math.min(step.streakBefore, MAX_STREAK_BONUS);
  const quarters = rules.points.round_quarters;
  const m = quarters[Math.min(step.roundNo, quarters.length) - 1] ?? 0;
  const top = b * (20 * t + 10 * r + 2 * t * s) * m;
  const bottom = 80 * t;
  return (top - (top % bottom)) / bottom;
}

export function levelFor(levels: Level[], points: number): Level {
  return levels.reduce((best, level) =>
    level.min_points <= points && level.min_points >= best.min_points ? level : best);
}
export const nextLevel = (levels: Level[], points: number): Level | null =>
  levels.filter((level) => level.min_points > points).sort((a, b) => a.min_points - b.min_points)[0] ?? null;

export function longestStreak(steps: { is_correct: boolean | null }[]): number {
  let best = 0;
  let current = 0;
  for (const step of steps) best = Math.max(best, (current = step.is_correct ? current + 1 : 0));
  return best;
}
/** Correct answers in a row at the end of the settled steps. */
export function currentStreak(steps: { is_correct: boolean | null }[]): number {
  const settled = steps.filter((step) => step.is_correct !== null);
  return settled.length - 1 - settled.findLastIndex((step) => !step.is_correct);
}

export const cluePrice = (rules: Pick<RuleVersion, "clue_prices">, stage: { order_no: number; is_boss: boolean }): number =>
  rules.clue_prices[stage.is_boss ? "boss" : String(stage.order_no)] ?? 0;
export const passMark = (rules: Pick<RuleVersion, "pass_rules">, isBoss: boolean): number =>
  isBoss ? rules.pass_rules.boss : rules.pass_rules.normal;
export const starsFor = (rules: Pick<RuleVersion, "star_rules">, isBoss: boolean, correct: number): number =>
  isBoss ? 0 : rules.star_rules.thresholds.filter((needed) => correct >= needed).length;
