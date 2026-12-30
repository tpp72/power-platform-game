import "server-only";
import { createHash, randomInt } from "node:crypto";
import { BSON, type ObjectId } from "mongodb";
import type {
  ActiveAttempts, Answer, AttemptResultView, AttemptView, Canvas, ClueSale, CutsceneView, OpenStep, StepResult, SubmitResult,
} from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import type { Attempt, AttemptStep, MissionStep, MissionVersion, RuleVersion, Stage } from "../data/rows.ts";
import { isDuplicate, type Data } from "../data/table.ts";
import { AnswerError, gradeAnswer } from "../grading/steps.ts";
import { ApiError, conflict, forbidden, invalid, notFound } from "../http/errors.ts";
import { finishAttempt, isExpired, RESUME_MS } from "../scoring/finish.ts";
import { cluePrice, currentStreak, stepPoints } from "../scoring/score.ts";
import { clueCard, currentRules, cutscene, openStage, playableVersions } from "./stages.ts";

const GRACE_MS = 2_000;
const MAX_CANVAS_BYTES = 64 * 1024;

/** Everything about a round that stays fixed while it is played. */
interface Round { attempt: Attempt; stage: Stage; mission: MissionVersion; title: string; rules: RuleVersion }

async function loadRound(data: Data, attempt: Attempt): Promise<Round> {
  const [stage, mission, rules] = await Promise.all([
    data.table("stage").withDeleted().findOne({ _id: attempt.stage_id }),
    data.table("mission_version").withDeleted().findOne({ _id: attempt.mission_version_id }),
    data.table("rule_version").withDeleted().findOne({ _id: attempt.rule_version_id }),
  ]);
  if (!stage || !mission || !rules) throw new ApiError(500, "server_error", "ข้อมูลของรอบนี้ไม่ครบ");
  const parent = await data.table("mission").withDeleted().findOne({ _id: mission.mission_id });
  return { attempt, stage, mission, rules, title: parent?.title ?? "" };
}

async function ownAttempt(data: Data, player: Player, id: ObjectId): Promise<Attempt> {
  const attempt = await data.owned("attempt", player.id).findOne({ _id: id });
  if (!attempt) throw notFound("รอบนี้");
  return attempt;
}

/** The round must still be running. One that ran out is closed here instead of waiting for the job. */
async function activeAttempt(data: Data, player: Player, id: ObjectId, now: Date): Promise<Attempt> {
  const attempt = await ownAttempt(data, player, id);
  if (isExpired(attempt, now)) await finishAttempt(data, player.id, id, now, true);
  else if (attempt.status === "active") return attempt;
  throw conflict("attempt_finished", "รอบนี้จบแล้ว", { attempt_id: id.toHexString() });
}

const missionStep = (mission: MissionVersion, stepNo: number): MissionStep => {
  const step = mission.steps.find((row) => row.step_no === stepNo);
  if (!step) throw notFound("ขั้นนี้");
  return step;
};
const attemptStep = (attempt: Attempt, stepNo: number): AttemptStep => {
  const step = attempt.steps.find((row) => row.step_no === stepNo);
  if (!step) throw notFound("ขั้นนี้");
  return step;
};
const nextStep = (attempt: Attempt): AttemptStep | null => attempt.steps.find((step) => step.is_correct === null) ?? null;
const correctCount = (attempt: Attempt) => attempt.steps.filter((step) => step.is_correct).length;
const pointsSoFar = (attempt: Attempt) => attempt.steps.reduce((sum, step) => sum + step.points, 0);
const nextStepNo = (attempt: Attempt) => {
  const next = nextStep(attempt);
  return next && !next.opened_at ? next.step_no : null;
};

// ---- Views: the only place mission content is turned into something the browser may see ----

/** Same order every time for one round, so a reload does not move the pieces. */
function shuffled(items: unknown, seed: string): unknown {
  if (!Array.isArray(items)) return items;
  const place = (item: { id?: unknown }) => createHash("sha256").update(`${seed}:${String(item?.id)}`).digest("hex");
  return items.map((item) => ({ item, at: place(item) })).sort((a, b) => (a.at < b.at ? -1 : 1)).map(({ item }) => item);
}

function openStepView({ attempt, mission }: Round, step: AttemptStep, now: Date): OpenStep {
  const content = missionStep(mission, step.step_no);
  const seed = `${attempt._id}:${step.step_no}`;
  const { components, options, ...rest } = content.public_data;
  return {
    step_no: step.step_no, type: content.type, difficulty: content.difficulty, time_limit_s: content.time_limit_s,
    public_data: {
      ...rest,
      ...(components === undefined ? {} : { components: shuffled(components, seed) }),
      ...(options === undefined ? {} : { options: shuffled(options, seed) }),
    },
    opened_at: step.opened_at!.toISOString(), deadline_at: step.deadline_at!.toISOString(),
    remaining_ms: Math.max(0, step.deadline_at!.getTime() - now.getTime()), draft: step.draft,
  };
}

/** Holds the solution, so it refuses to describe a step that is not settled. */
function stepResult(mission: MissionVersion, step: AttemptStep): StepResult {
  if (step.is_correct === null) throw new Error("step is not settled");
  const { solution_canvas, explanation } = missionStep(mission, step.step_no).grading_data;
  return {
    step_no: step.step_no, is_correct: step.is_correct, timed_out: !step.is_correct && step.answer === null,
    points: step.points, answer: step.answer as Answer | null,
    solution_canvas: solution_canvas as Answer, explanation: String(explanation),
  };
}
/** Steps never opened are left out, so letting a round run out does not reveal their solutions. */
const settledResults = ({ attempt, mission }: Round) =>
  attempt.steps.filter((step) => step.is_correct !== null && step.opened_at).map((step) => stepResult(mission, step));

/** The boss scene due after step 5 or 10. The hero leads with 4 of 5 or 8 of 10 correct. */
async function midCutscene(data: Data, stage: Stage, attempt: Attempt, stepNo: number): Promise<CutsceneView | null> {
  if (stepNo !== 5 && stepNo !== 10) return null;
  const correct = attempt.steps.filter((step) => step.step_no <= stepNo && step.is_correct).length;
  return cutscene(data, stage, `after_step_${stepNo}`, correct >= (stepNo === 5 ? 4 : 8) ? "advantage" : "disadvantage");
}

async function attemptView(data: Data, round: Round, now: Date): Promise<AttemptView> {
  const { attempt, stage, mission, title } = round;
  const next = nextStep(attempt);
  const waitingFor = nextStepNo(attempt);
  return {
    id: attempt._id.toHexString(), stage_id: stage._id.toHexString(), status: "active", round_no: attempt.round_no,
    mission_title: title, start_canvas: mission.start_canvas, dataset: mission.dataset,
    total_steps: attempt.steps.length, correct_count: correctCount(attempt), streak: currentStreak(attempt.steps),
    points_so_far: pointsSoFar(attempt), clue_cost: attempt.clue_cost,
    resumable_until: new Date(attempt.last_seen_at.getTime() + RESUME_MS).toISOString(),
    results: settledResults(round),
    open_step: next?.opened_at ? openStepView(round, next, now) : null,
    next_step_no: waitingFor,
    cutscene: waitingFor === 1 ? await cutscene(data, stage, "intro", "always")
      : waitingFor ? await midCutscene(data, stage, attempt, waitingFor - 1) : null,
  };
}

async function resultView(data: Data, round: Round): Promise<AttemptResultView> {
  const { attempt, stage } = round;
  const result = attempt.result!;
  const [achievements, badges] = await Promise.all([
    data.table("achievement").withDeleted().find({ _id: { $in: result.achievements.map((row) => row.achievement_id) } }),
    data.table("badge").withDeleted().find({ _id: { $in: result.achievements.map((row) => row.badge_id) } }),
  ]);
  const { passed, stars, correct_count, best_streak, gross_points, clue_cost, net_points, total_points, level_before, level_after, expired } = result;
  return {
    id: attempt._id.toHexString(), stage_id: stage._id.toHexString(), status: "finished", round_no: attempt.round_no,
    finished_at: attempt.finished_at!.toISOString(), expired, passed, stars, correct_count, total_steps: attempt.steps.length,
    best_streak, gross_points, clue_cost, net_points,
    bonuses: result.bonuses as AttemptResultView["bonuses"], total_points, level_before, level_after,
    achievements: result.achievements.flatMap((row) => {
      const badge = badges.find((b) => b._id.equals(row.badge_id));
      const achievement = achievements.find((a) => a._id.equals(row.achievement_id));
      return badge && achievement
        ? [{ id: achievement._id.toHexString(), name: achievement.name, tier: row.tier, badge: badgeView(badge) }] : [];
    }),
    results: settledResults(round),
    cutscene: await cutscene(data, stage, "ending", passed ? "passed" : "failed"),
  };
}
export const badgeView = (badge: { _id: ObjectId; name: string; description: string; image_file: string | null }) =>
  ({ id: badge._id.toHexString(), name: badge.name, description: badge.description, image_file: badge.image_file });

// ---- Actions ----

/** Starts a round, or returns the one still open for this stage. */
export async function startAttempt(data: Data, player: Player, stageId: ObjectId, now: Date): Promise<AttemptView> {
  const stage = await openStage(data, player, stageId);
  const attempts = data.owned("attempt", player.id);
  const running = async (): Promise<AttemptView | null> => {
    const active = await attempts.findOne({ stage_id: stage._id, status: "active" });
    if (active && isExpired(active, now)) {
      await finishAttempt(data, player.id, active._id, now, true);
      return null;
    }
    return active ? attemptView(data, await loadRound(data, active), now) : null;
  };
  const resumed = await running();
  if (resumed) return resumed;

  if (!(await data.owned("player_stage", player.id).findOne({ stage_id: stage._id, run_completed: true }))) {
    throw forbidden("run_required", "ต้องจบช่วงวิ่งของด่านนี้ก่อน");
  }
  const [versions, [last], rules] = await Promise.all([
    playableVersions(data, stage._id),
    attempts.withDeleted().find({ stage_id: stage._id }, { sort: { round_no: -1 }, limit: 1 }),
    currentRules(data, now),
  ]);
  if (!versions.length) throw conflict("stage_not_ready", "ด่านนี้ยังไม่มีภารกิจ");
  // The mission of the round before is left out, even if it has a newer version now.
  const lastMission = last && (await data.table("mission_version").withDeleted().findOne({ _id: last.mission_version_id }));
  const candidates = await data.table("mission_version").find({ _id: { $in: versions } });
  const fresh = candidates.filter((version) => !lastMission?.mission_id.equals(version.mission_id));
  const pool = fresh.length ? fresh : candidates;
  const mission = pool[randomInt(pool.length)]!;
  try {
    const attempt = await attempts.insert({
      user_id: player.id, stage_id: stage._id, mission_version_id: mission._id, rule_version_id: rules._id,
      round_no: (last?.round_no ?? 0) + 1, clue_cost: 0, last_seen_at: now, status: "active", finished_at: null, result: null,
      steps: mission.steps.map(({ step_no }) =>
        ({ step_no, opened_at: null, deadline_at: null, draft: null, answer: null, is_correct: null, points: 0 })),
    });
    return await attemptView(data, await loadRound(data, attempt), now);
  } catch (error) {
    const other = isDuplicate(error) ? await running() : null; // the button was pressed twice
    if (other) return other;
    throw error;
  }
}

export async function openStep(data: Data, player: Player, id: ObjectId, stepNo: number, now: Date): Promise<OpenStep> {
  const attempt = await activeAttempt(data, player, id, now);
  const round = await loadRound(data, attempt);
  const step = attemptStep(attempt, stepNo);
  if (step.is_correct !== null) throw conflict("step_not_ready", "ขั้นนี้จบแล้ว", { next_step_no: nextStep(attempt)?.step_no ?? null });
  if (nextStep(attempt)!.step_no !== stepNo) {
    throw conflict("step_not_ready", "ต้องทำขั้นก่อนหน้าให้จบก่อน", { next_step_no: nextStep(attempt)!.step_no });
  }
  if (step.opened_at) return openStepView(round, step, now); // the clock keeps its first start
  const deadline = new Date(now.getTime() + missionStep(round.mission, stepNo).time_limit_s * 1000);
  const opened = await data.owned("attempt", player.id).update(
    { _id: id, status: "active", steps: { $elemMatch: { step_no: stepNo, opened_at: null } } },
    { $set: { "steps.$.opened_at": now, "steps.$.deadline_at": deadline, last_seen_at: now } },
  );
  const latest = opened ?? (await activeAttempt(data, player, id, now));
  return openStepView({ ...round, attempt: latest }, attemptStep(latest, stepNo), now);
}

/** Refuses keys that mean something to MongoDB, and nesting deep enough to be an attack. */
function checkCanvas(value: unknown, depth = 0): void {
  if (depth > 20) throw invalid("ผืนงานซ้อนกันลึกเกินไป");
  if (typeof value !== "object" || value === null) return;
  for (const [key, inner] of Object.entries(value)) {
    if (key.startsWith("$") || key.includes(".") || key === "_bsontype" || key === "__proto__") throw invalid("ชื่อฟิลด์ในผืนงานใช้ไม่ได้");
    checkCanvas(inner, depth + 1);
  }
}

export async function saveDraft(data: Data, player: Player, id: ObjectId, stepNo: number, draft: Canvas, now: Date): Promise<{ saved_at: string }> {
  checkCanvas(draft);
  if (BSON.calculateObjectSize(draft) > MAX_CANVAS_BYTES) throw invalid("ผืนงานใหญ่เกิน 64 KB");
  await activeAttempt(data, player, id, now);
  const saved = await data.owned("attempt", player.id).update(
    { _id: id, status: "active", steps: { $elemMatch: { step_no: stepNo, opened_at: { $ne: null }, is_correct: null } } },
    { $set: { "steps.$.draft": draft, last_seen_at: now } },
  );
  if (!saved) throw conflict("step_not_ready", "ขั้นนี้ยังไม่เปิดหรือจบแล้ว");
  return { saved_at: now.toISOString() };
}

async function submitView(data: Data, round: Round, stepNo: number): Promise<SubmitResult> {
  const { attempt, stage, mission } = round;
  return {
    result: stepResult(mission, attemptStep(attempt, stepNo)), streak: currentStreak(attempt.steps),
    correct_count: correctCount(attempt), points_so_far: pointsSoFar(attempt), next_step_no: nextStepNo(attempt),
    cutscene: await midCutscene(data, stage, attempt, stepNo),
  };
}

/**
 * Judges an answer once. `now` is when the request arrived, so slow grading never costs time.
 * A null answer, or one that arrives after the grace period, settles the step as out of time.
 */
export async function submitStep(data: Data, player: Player, id: ObjectId, stepNo: number, answer: Answer | null, now: Date): Promise<SubmitResult> {
  const current = await ownAttempt(data, player, id);
  // Sent again after a lost reply: the first result stands, also when the round is over.
  if (attemptStep(current, stepNo).is_correct !== null) return submitView(data, await loadRound(data, current), stepNo);

  const attempt = await activeAttempt(data, player, id, now);
  const round = await loadRound(data, attempt);
  const step = attemptStep(attempt, stepNo);
  if (!step.opened_at || !step.deadline_at) throw conflict("step_not_ready", "ยังไม่ได้เปิดขั้นนี้", { next_step_no: nextStep(attempt)?.step_no ?? null });

  const content = missionStep(round.mission, stepNo);
  const remainingMs = step.deadline_at.getTime() - now.getTime();
  const inTime = answer !== null && remainingMs >= -GRACE_MS;
  let correct = false;
  if (inTime) {
    try {
      correct = gradeAnswer(content, answer);
    } catch (error) {
      if (!(error instanceof AnswerError)) throw error;
      throw new ApiError(422, content.type === "formula" ? "formula_error" : "invalid_input", error.message, {
        field: error.field, ...(error.position === undefined ? {} : { position: error.position }),
      });
    }
  }
  const points = correct
    ? stepPoints(round.rules, {
        difficulty: content.difficulty, timeLimitMs: content.time_limit_s * 1000, remainingMs,
        streakBefore: currentStreak(attempt.steps), roundNo: attempt.round_no,
      })
    : 0;
  const saved = await data.owned("attempt", player.id).update(
    { _id: id, status: "active", steps: { $elemMatch: { step_no: stepNo, is_correct: null } } },
    { $set: { "steps.$.answer": inTime ? answer : null, "steps.$.is_correct": correct, "steps.$.points": points, last_seen_at: now } },
  );
  // Another request settled it first: answer with what was stored.
  return submitView(data, { ...round, attempt: saved ?? (await ownAttempt(data, player, id)) }, stepNo);
}

/** Buys one clue. The price is taken from this round's points at the end, never from saved points. */
export async function buyClue(data: Data, player: Player, id: ObjectId, slotNo: number, now: Date): Promise<ClueSale> {
  const { stage, rules } = await loadRound(data, await activeAttempt(data, player, id, now));
  const clue = await data.table("clue").findOne({ stage_id: stage._id, slot_no: slotNo });
  if (!clue) throw notFound("คำใบ้นี้");
  const price = cluePrice(rules, stage);
  const buy = () => data.transaction(async (tx): Promise<ClueSale> => {
    const owned = await tx.owned("player_clue", player.id).findOne({ clue_id: clue._id });
    if (owned) {
      if (!owned.attempt_id?.equals(id)) throw conflict("clue_owned", "มีคำใบ้ใบนี้อยู่แล้ว");
      const attempt = await tx.owned("attempt", player.id).findOne({ _id: id });
      return { clue: clueCard(clue, owned), price: owned.price, clue_cost: attempt!.clue_cost }; // pressed twice
    }
    const charged = await tx.owned("attempt", player.id).update(
      { _id: id, status: "active" }, { $inc: { clue_cost: price }, $set: { last_seen_at: now } },
    );
    if (!charged) throw conflict("attempt_finished", "รอบนี้จบแล้ว");
    const bought = await tx.owned("player_clue", player.id).insert({
      user_id: player.id, clue_id: clue._id, source: "bought", price, attempt_id: id,
    });
    return { clue: clueCard(clue, bought), price, clue_cost: charged.clue_cost };
  });
  return buy().catch((error: unknown) => (isDuplicate(error) ? buy() : Promise.reject(error)));
}

export async function finishRound(data: Data, player: Player, id: ObjectId, now: Date): Promise<AttemptResultView> {
  const attempt = await ownAttempt(data, player, id);
  const finished = await finishAttempt(data, player.id, id, now, isExpired(attempt, now));
  return resultView(data, await loadRound(data, finished));
}

/** The state of any of the player's rounds, for a page reload or the history. */
export async function getAttempt(data: Data, player: Player, id: ObjectId, now: Date): Promise<AttemptView | AttemptResultView> {
  const attempt = await ownAttempt(data, player, id);
  if (attempt.status === "finished" || isExpired(attempt, now)) return finishRound(data, player, id, now);
  return attemptView(data, await loadRound(data, attempt), now);
}

export async function activeAttempts(data: Data, player: Player, now: Date): Promise<ActiveAttempts> {
  const active = await data.owned("attempt", player.id).find({ status: "active" }, { sort: { last_seen_at: -1 } });
  const answer: ActiveAttempts = { attempts: [], just_expired: [] };
  for (const attempt of active) {
    if (isExpired(attempt, now)) answer.just_expired.push(await finishRound(data, player, attempt._id, now));
    else answer.attempts.push(await attemptView(data, await loadRound(data, attempt), now));
  }
  return answer;
}
