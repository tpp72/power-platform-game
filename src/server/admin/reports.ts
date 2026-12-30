import "server-only";
import type { Document, ObjectId } from "mongodb";
import type { MissionStep } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { invalid } from "../http/errors.ts";
import { idParam, timeParam } from "./common.ts";

const DAY_MS = 86_400_000;
/** Reading and answering faster than this suggests that the answer was known beforehand. */
const FAST_MS = 3_000;
const FAST_ANSWERS = 10;
const MIN_ANSWERERS = 50;
const HIGH_POINTS = 5_000;
const HIGH_TIMES_MEDIAN = 5;

const ratio = (part: number, whole: number): number | null => (whole ? Math.round((part / whole) * 1000) / 1000 : null);
const rounded = (value: number | null | undefined): number | null => (value == null ? null : Math.round(value));
const countIf = (condition: unknown): Document => ({ $sum: { $cond: [condition, 1, 0] } });
const took = { $subtract: ["$steps.answered_at", "$steps.opened_at"] };
const completed = { $and: [{ $eq: ["$status", "finished"] }, { $ne: ["$result.expired", true] }] };

interface Scope { from: Date; to: Date; range: { $gte: Date; $lt: Date }; stageIds: ObjectId[] | null; inStages: Document }

function dates(url: URL, now: Date): { from: Date; to: Date } {
  const to = timeParam(url, "to") ?? now;
  const from = timeParam(url, "from") ?? new Date(to.getTime() - 30 * DAY_MS);
  if (from >= to) throw invalid("from ต้องมาก่อน to");
  if (to.getTime() - from.getTime() > 400 * DAY_MS) throw invalid("ช่วงวันที่ยาวได้ไม่เกิน 400 วัน");
  return { from, to };
}
/** The last 30 days unless told otherwise. Rounds belong to the time they started. */
async function scope(data: Data, url: URL, now: Date): Promise<Scope> {
  const { from, to } = dates(url, now);
  const [stage, world] = [idParam(url, "stage_id"), idParam(url, "world_id")];
  let stageIds: ObjectId[] | null = null;
  if (stage || world) {
    const stages = await data.table("stage").withDeleted().find({ ...(stage ? { _id: stage } : {}), ...(world ? { world_id: world } : {}) });
    stageIds = stages.map((row) => row._id);
  }
  return { from, to, range: { $gte: from, $lt: to }, stageIds, inStages: stageIds ? { stage_id: { $in: stageIds } } : {} };
}

export async function overview(data: Data, url: URL, now: Date) {
  const { from, to, range, inStages } = await scope(data, url, now);
  const active = (table: "attempt" | "stage_run") => data.table(table).withDeleted().aggregate<{ _id: ObjectId }>(
    { created_at: range, ...inStages }, [{ $group: { _id: "$user_id" } }],
  );
  const [members, guests, players, runners, [rounds]] = await Promise.all([
    data.table("user_profile").withDeleted().count({ created_at: range, is_guest: false }),
    data.table("user_profile").withDeleted().count({ created_at: range, is_guest: true }),
    active("attempt"), active("stage_run"),
    data.table("attempt").withDeleted().aggregate<{ started: number; completed: number }>(
      { created_at: range, ...inStages }, [{ $group: { _id: null, started: { $sum: 1 }, completed: countIf(completed) } }],
    ),
  ]);
  const started = rounds?.started ?? 0;
  return {
    from, to, new_members: members, new_guests: guests,
    active_players: new Set([...players, ...runners].map((row) => String(row._id))).size,
    rounds_started: started, rounds_completed: rounds?.completed ?? 0, completion_rate: ratio(rounds?.completed ?? 0, started),
  };
}

export async function stageReport(data: Data, url: URL, now: Date) {
  const { from, to, range, stageIds, inStages } = await scope(data, url, now);
  const [stages, worlds, clues, rounds, quits, runs] = await Promise.all([
    data.table("stage").withDeleted().find(stageIds ? { _id: { $in: stageIds } } : {}, { sort: { order_no: 1 } }),
    data.table("world").withDeleted().find({}, { sort: { order_no: 1 } }),
    data.table("clue").withDeleted().find(inStages, { projection: { stage_id: 1 } }),
    data.table("attempt").withDeleted().aggregate<{ _id: ObjectId; started: number; completed: number; passed: number; points: number | null }>(
      { created_at: range, ...inStages },
      [{
        $group: {
          _id: "$stage_id", started: { $sum: 1 }, completed: countIf(completed), passed: countIf({ $eq: ["$result.passed", true] }),
          points: { $avg: { $cond: [completed, "$result.net_points", null] } },
        },
      }],
    ),
    // The last step a player opened in a round they left.
    data.table("attempt").withDeleted().aggregate<{ _id: { stage_id: ObjectId; step_no: number }; count: number }>(
      { created_at: range, ...inStages, "result.expired": true },
      [
        {
          $project: {
            stage_id: 1,
            step_no: { $max: { $map: { input: "$steps", in: { $cond: [{ $ne: ["$$this.opened_at", null] }, "$$this.step_no", 0] } } } },
          },
        },
        { $group: { _id: { stage_id: "$stage_id", step_no: "$step_no" }, count: { $sum: 1 } } }, { $sort: { "_id.step_no": 1 } },
      ],
    ),
    data.table("stage_run").withDeleted().aggregate<{ _id: { stage_id: ObjectId; end_reason: string | null }; count: number }>(
      { created_at: range, ...inStages }, [{ $group: { _id: { stage_id: "$stage_id", end_reason: "$end_reason" }, count: { $sum: 1 } } }],
    ),
  ]);
  const taken = await data.table("player_clue").withDeleted().aggregate<{ _id: { clue_id: ObjectId; source: "found" | "bought" }; count: number }>(
    { created_at: range, ...(stageIds ? { clue_id: { $in: clues.map((clue) => clue._id) } } : {}) },
    [{ $group: { _id: { clue_id: "$clue_id", source: "$source" }, count: { $sum: 1 } } }],
  );
  const stageOfClue = new Map(clues.map((clue) => [String(clue._id), String(clue.stage_id)]));
  const worldOrder = (id: ObjectId) => worlds.findIndex((world) => world._id.equals(id));

  const items = stages.map((stage) => {
    const id = String(stage._id);
    const mine = rounds.find((row) => String(row._id) === id);
    const cluesBy = (source: string) => taken
      .filter((row) => row._id.source === source && stageOfClue.get(String(row._id.clue_id)) === id).reduce((sum, row) => sum + row.count, 0);
    return {
      stage_id: stage._id, world_id: stage.world_id, world: worlds.find((world) => world._id.equals(stage.world_id))?.name ?? "",
      order_no: stage.order_no, is_boss: stage.is_boss, deleted: stage.deleted_at !== null,
      rounds_started: mine?.started ?? 0, rounds_completed: mine?.completed ?? 0, pass_rate: ratio(mine?.passed ?? 0, mine?.completed ?? 0),
      average_points: rounded(mine?.points), clues_found: cluesBy("found"), clues_bought: cluesBy("bought"),
      /** How runs ended. `open` ones were left or are still being played. */
      runs: Object.fromEntries(runs.filter((row) => String(row._id.stage_id) === id).map((row) => [row._id.end_reason ?? "open", row.count])),
      /** step_no 0: left before opening the first step. */
      quit_at: quits.filter((row) => String(row._id.stage_id) === id).map((row) => ({ step_no: row._id.step_no, count: row.count })),
    };
  }).filter((row) => !row.deleted || row.rounds_started > 0);
  return { from, to, items: items.sort((a, b) => worldOrder(a.world_id) - worldOrder(b.world_id) || a.order_no - b.order_no) };
}

/** What the player picked, in words where the step has words for it. */
function answerLabel(step: MissionStep | undefined, answer: Record<string, unknown>): string {
  const { options, components, fields } = (step?.public_data ?? {}) as Record<string, { id: string; label?: string; options?: { id: string; label: string }[] }[] | undefined>;
  return Object.entries(answer).map(([key, value]) => {
    const choices = key === "choice" ? options : (fields?.find((field) => field.id === key)?.options ?? components);
    return choices?.find((choice) => choice.id === value)?.label ?? String(value);
  }).join(", ");
}

export async function questionReport(data: Data, url: URL, now: Date) {
  const { from, to, range, inStages } = await scope(data, url, now);
  const steps: Document[] = [
    { $unwind: "$steps" }, { $match: { "steps.opened_at": { $ne: null }, "steps.is_correct": { $ne: null } } },
  ];
  type Key = { version: ObjectId; step_no: number };
  const [totals, wrong] = await Promise.all([
    data.table("attempt").withDeleted().aggregate<{ _id: Key; answers: number; correct: number; players: number; ms: number; timed: number }>(
      { created_at: range, ...inStages },
      [
        ...steps,
        {
          $group: {
            _id: { version: "$mission_version_id", step_no: "$steps.step_no", user: "$user_id" }, answers: { $sum: 1 },
            correct: countIf("$steps.is_correct"), ms: { $sum: took }, timed: countIf({ $gt: ["$steps.answered_at", null] }),
          },
        },
        {
          $group: {
            _id: { version: "$_id.version", step_no: "$_id.step_no" }, players: { $sum: 1 }, answers: { $sum: "$answers" },
            correct: { $sum: "$correct" }, ms: { $sum: "$ms" }, timed: { $sum: "$timed" },
          },
        },
      ],
    ),
    data.table("attempt").withDeleted().aggregate<{ _id: Key; top: { answer: Record<string, unknown>; count: number }[] }>(
      { created_at: range, ...inStages },
      [
        ...steps, { $match: { "steps.is_correct": false, "steps.answer": { $ne: null } } },
        { $group: { _id: { version: "$mission_version_id", step_no: "$steps.step_no", answer: "$steps.answer" }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $group: { _id: { version: "$_id.version", step_no: "$_id.step_no" }, top: { $firstN: { n: 3, input: { answer: "$_id.answer", count: "$count" } } } } },
      ],
    ),
  ]);
  const versions = await data.table("mission_version").withDeleted().find({ _id: { $in: totals.map((row) => row._id.version) } });
  const missions = await data.table("mission").withDeleted().find({ _id: { $in: versions.map((version) => version.mission_id) } });
  const versionOf = new Map(versions.map((version) => [String(version._id), version]));
  const missionOf = new Map(missions.map((mission) => [String(mission._id), mission]));
  const wrongOf = new Map(wrong.map((row) => [`${row._id.version}:${row._id.step_no}`, row.top]));

  const items = totals.flatMap((row) => {
    const version = versionOf.get(String(row._id.version));
    const mission = version && missionOf.get(String(version.mission_id));
    if (!version || !mission) return [];
    const step = version.steps.find((s) => s.step_no === row._id.step_no);
    const share = row.correct / row.answers;
    return [{
      mission_id: mission._id, mission_title: mission.title, version_no: version.version_no, stage_id: mission.stage_id, step_no: row._id.step_no,
      type: step?.type ?? null, prompt: String(step?.public_data.prompt ?? ""), players: row.players, answers: row.answers,
      correct_rate: ratio(row.correct, row.answers), average_ms: row.timed ? Math.round(row.ms / row.timed) : null,
      common_wrong: (wrongOf.get(`${row._id.version}:${row._id.step_no}`) ?? []).map((w) => ({ answer: answerLabel(step, w.answer), count: w.count })),
      flag: row.players < MIN_ANSWERERS ? null : share < 0.2 ? "too_hard" as const : share > 0.95 ? "too_easy" as const : null,
    }];
  });
  items.sort((a, b) => Number(b.flag !== null) - Number(a.flag !== null) || a.correct_rate! - b.correct_rate! || a.step_no - b.step_no);
  return { from, to, total: items.length, items: items.slice(0, 500) };
}

const FAST = [
  { $unwind: "$steps" }, { $match: { "steps.is_correct": true, "steps.answered_at": { $type: "date" } } },
  { $group: { _id: "$user_id", correct: { $sum: 1 }, fast: countIf({ $lt: [took, FAST_MS] }), average_ms: { $avg: took } } },
];
interface Speed { _id: ObjectId; correct: number; fast: number; average_ms: number }

/** Shown next to a player and next to a reward claim. */
export async function answerSpeed(data: Data, userId: ObjectId) {
  const [found] = await data.owned("attempt", userId).aggregate<Speed>({}, FAST);
  const fast = found?.fast ?? 0;
  return { correct_answers: found?.correct ?? 0, fast_answers: fast, average_ms: rounded(found?.average_ms), suspicious: fast >= FAST_ANSWERS };
}

/** Signals for a person to look into. Nothing is ever suspended automatically. */
export async function anomalies(data: Data, url: URL, now: Date) {
  const { from, to } = dates(url, now);
  const earned = { effective_at: { $gte: from, $lt: to }, source_type: { $ne: "admin_adjustment" as const } };
  const perPlayer = { $group: { _id: "$user_id", points: { $sum: "$points" } } };
  const [fast, [middle]] = await Promise.all([
    data.table("attempt").aggregate<Speed>(
      { created_at: { $gte: from, $lt: to } }, [...FAST, { $match: { fast: { $gte: FAST_ANSWERS } } }, { $sort: { fast: -1 } }, { $limit: 100 }],
    ),
    data.table("point_ledger").aggregate<{ median: number }>(
      earned, [perPlayer, { $group: { _id: null, median: { $median: { input: "$points", method: "approximate" } } } }],
    ),
  ]);
  const threshold = Math.max(HIGH_POINTS, (middle?.median ?? 0) * HIGH_TIMES_MEDIAN);
  const high = await data.table("point_ledger").aggregate<{ _id: ObjectId; points: number }>(
    earned, [perPlayer, { $match: { points: { $gte: threshold } } }, { $sort: { points: -1 } }, { $limit: 100 }],
  );
  const players = await data.table("user_profile").find({ _id: { $in: [...fast, ...high].map((row) => row._id) } });
  const who = (id: ObjectId) => {
    const profile = players.find((row) => row._id.equals(id));
    return profile ? [{ user_id: id, nickname: profile.nickname, status: profile.status, is_guest: profile.is_guest }] : [];
  };
  return {
    from, to, points_threshold: threshold, median_points: rounded(middle?.median) ?? 0,
    fast_answers: fast.flatMap((row) => who(row._id).map((p) => ({ ...p, fast_answers: row.fast, correct_answers: row.correct, average_ms: rounded(row.average_ms) }))),
    high_points: high.flatMap((row) => who(row._id).map((p) => ({ ...p, points: row.points }))),
  };
}
