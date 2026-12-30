import "server-only";
import type { ObjectId } from "mongodb";
import type { ClueCard, CutsceneView, GameMap, MapStage, StageClues, WorldCode } from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import type { Clue, Cutscene, PlayerClue, RuleVersion, Stage, World } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { ApiError, forbidden, notFound } from "../http/errors.ts";
import { cluePrice } from "../scoring/score.ts";

export const CLUES_PER_STAGE = 3;
/** Rounds alternate between missions, so a stage opens only with two or more. */
export const MIN_MISSIONS = 2;

export async function currentRules(data: Data, now: Date): Promise<RuleVersion> {
  const rules = await data.table("rule_version").find(
    { active_from: { $lte: now } }, { sort: { active_from: -1, version_no: -1 }, limit: 1 },
  );
  if (!rules[0]) throw new ApiError(500, "server_error", "ยังไม่ได้ตั้งกติกาแต้ม");
  return rules[0];
}

async function publishedVersionIds(data: Data, stageIds: ObjectId[]): Promise<{ stage_id: ObjectId; version_id: ObjectId }[]> {
  const missions = await data.table("mission").find({ stage_id: { $in: stageIds }, current_version_id: { $ne: null } });
  const published = await data.table("mission_version").find(
    { _id: { $in: missions.map((mission) => mission.current_version_id!) }, status: "published" }, { projection: { _id: 1 } },
  );
  const live = new Set(published.map((version) => version._id.toHexString()));
  return missions.filter((mission) => live.has(mission.current_version_id!.toHexString()))
    .map((mission) => ({ stage_id: mission.stage_id, version_id: mission.current_version_id! }));
}
export const playableVersions = async (data: Data, stageId: ObjectId): Promise<ObjectId[]> =>
  (await publishedVersionIds(data, [stageId])).map((row) => row.version_id);

/** The lock rule in one place: the first stage of every world is open, the rest follow the stage before them. */
function lockReason(player: Player, order: number, previousPassed: boolean): MapStage["lock_reason"] {
  if (order === 1) return null;
  if (player.profile.is_guest) return "signup_required";
  return previousPassed ? null : "previous_stage";
}

export async function gameMap(data: Data, player: Player): Promise<GameMap> {
  const [worlds, stages, progress, owned, active] = await Promise.all([
    data.table("world").find({}, { sort: { order_no: 1 } }),
    data.table("stage").find({}, { sort: { order_no: 1 } }),
    data.owned("player_stage", player.id).find(),
    data.owned("player_clue", player.id).find(),
    data.owned("attempt", player.id).find({ status: "active" }, { projection: { stage_id: 1 } }),
  ]);
  const [clues, versions] = await Promise.all([
    data.table("clue").find({}, { projection: { stage_id: 1 } }),
    publishedVersionIds(data, stages.map((stage) => stage._id)),
  ]);
  const progressOf = new Map(progress.map((row) => [row.stage_id.toHexString(), row]));
  const activeOf = new Map(active.map((row) => [row.stage_id.toHexString(), row._id.toHexString()]));
  const ownedIds = new Set(owned.map((row) => row.clue_id.toHexString()));
  const missionCount = new Map<string, number>();
  for (const { stage_id } of versions) missionCount.set(stage_id.toHexString(), (missionCount.get(stage_id.toHexString()) ?? 0) + 1);

  return {
    worlds: worlds.map((world) => {
      const inWorld = stages.filter((stage) => stage.world_id.equals(world._id));
      return {
        id: world._id.toHexString(), code: world.code as WorldCode, name: world.name, order_no: world.order_no,
        stages: inWorld.map((stage, i): MapStage => {
          const id = stage._id.toHexString();
          const mine = progressOf.get(id);
          const before = inWorld[i - 1];
          const reason = lockReason(player, stage.order_no, Boolean(before && progressOf.get(before._id.toHexString())?.passed_at));
          return {
            id, order_no: stage.order_no, is_boss: stage.is_boss, step_count: stage.step_count,
            state: reason ? "locked" : mine?.passed_at ? "passed" : "open", lock_reason: reason, ready: (missionCount.get(id) ?? 0) >= MIN_MISSIONS,
            stars: mine?.best_stars ?? 0,
            clues_owned: clues.filter((c) => c.stage_id.equals(stage._id) && ownedIds.has(c._id.toHexString())).length,
            clues_total: CLUES_PER_STAGE, run_completed: mine?.run_completed ?? false,
            rounds_finished: mine?.rounds_finished ?? 0, active_attempt_id: activeOf.get(id) ?? null,
          };
        }),
      };
    }),
  };
}

/** Loads a stage the player may enter, or refuses with the reason it is locked. */
export async function openStage(data: Data, player: Player, stageId: ObjectId): Promise<Stage> {
  const stage = await data.table("stage").findOne({ _id: stageId });
  if (!stage) throw notFound("ด่านนี้");
  let previousPassed = false;
  if (stage.order_no > 1 && !player.profile.is_guest) {
    const [before] = await data.table("stage").find(
      { world_id: stage.world_id, order_no: { $lt: stage.order_no } }, { sort: { order_no: -1 }, limit: 1 },
    );
    previousPassed = Boolean(
      before && (await data.owned("player_stage", player.id).findOne({ stage_id: before._id, passed_at: { $ne: null } })),
    );
  }
  const reason = lockReason(player, stage.order_no, previousPassed);
  if (reason === "signup_required") throw forbidden("signup_required", "สมัครสมาชิกเพื่อเล่นด่านถัดไป");
  if (reason) throw forbidden("stage_locked", "ต้องผ่านด่านก่อนหน้าในโลกนี้ก่อน");
  return stage;
}

export async function worldOf(data: Data, stage: Stage): Promise<World> {
  const world = await data.table("world").withDeleted().findOne({ _id: stage.world_id });
  if (!world) throw new ApiError(500, "server_error", "ด่านนี้ไม่มีโลก");
  return world;
}

export const clueCard = (clue: Clue, owned: Pick<PlayerClue, "source">): ClueCard =>
  ({ id: clue._id.toHexString(), slot_no: clue.slot_no, body: clue.body, source: owned.source });

export async function stageClues(data: Data, player: Player, stageId: ObjectId, now: Date): Promise<StageClues> {
  const stage = await data.table("stage").findOne({ _id: stageId });
  if (!stage) throw notFound("ด่านนี้");
  const clues = await data.table("clue").find({ stage_id: stageId }, { sort: { slot_no: 1 } });
  const owned = await data.owned("player_clue", player.id).find({ clue_id: { $in: clues.map((clue) => clue._id) } });
  const ownedOf = new Map(owned.map((row) => [row.clue_id.toHexString(), row]));
  // During a round the price is the one fixed when the round began.
  const active = await data.owned("attempt", player.id).findOne({ stage_id: stageId, status: "active" });
  const rules = (active && (await data.table("rule_version").withDeleted().findOne({ _id: active.rule_version_id })))
    || (await currentRules(data, now));
  const price = cluePrice(rules, stage);
  return {
    clues: clues.flatMap((clue) => {
      const row = ownedOf.get(clue._id.toHexString());
      return row ? [clueCard(clue, row)] : [];
    }),
    missing: clues.filter((clue) => !ownedOf.has(clue._id.toHexString())).map((clue) => ({ slot_no: clue.slot_no, price })),
  };
}

/** The cutscene for a moment of a boss fight, preferring one made for exactly this situation. */
export async function cutscene(
  data: Data, stage: Stage, moment: Cutscene["moment"], condition: Cutscene["condition"],
): Promise<CutsceneView | null> {
  if (!stage.is_boss) return null;
  const found = await data.table("cutscene").find(
    { stage_id: stage._id, moment, condition: { $in: [condition, "always"] }, status: "published" },
  );
  const scene = found.find((row) => row.condition === condition) ?? found[0];
  return scene ? { moment: scene.moment, condition: scene.condition, frames: scene.frames, lines: scene.lines } : null;
}
