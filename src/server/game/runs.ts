import "server-only";
import type { ObjectId } from "mongodb";
import type { RunView, SearchResult } from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import type { SceneVersion, StageRun } from "../data/rows.ts";
import { isDuplicate, type Data } from "../data/table.ts";
import { ApiError, conflict, invalid, notFound } from "../http/errors.ts";
import { updateAchievements } from "../scoring/achievements.ts";
import { clueCard, openStage } from "./stages.ts";

const HEARTS = 3;

const sceneOf = (data: Data, stageId: ObjectId): Promise<SceneVersion | null> =>
  data.table("scene_version").findOne({ stage_id: stageId, status: "published" });

/** Starts the scene from the beginning. A run left open is closed as abandoned. */
export async function startRun(data: Data, player: Player, stageId: ObjectId, now: Date): Promise<RunView> {
  const stage = await openStage(data, player, stageId);
  const runs = data.owned("stage_run", player.id);
  const begin = async (): Promise<StageRun> => {
    await runs.update({ stage_id: stage._id, ended_at: null }, { $set: { end_reason: "abandoned", ended_at: now } });
    return runs.insert({ user_id: player.id, stage_id: stage._id, clues_this_run: [], end_reason: null, ended_at: null });
  };
  // Two starts at once: the later one replaces the run of the other.
  const run = await begin().catch((error: unknown) => (isDuplicate(error) ? begin() : Promise.reject(error)));

  const scene = await sceneOf(data, stage._id);
  const view = { id: run._id.toHexString(), stage_id: stage._id.toHexString(), hearts: HEARTS };
  if (!scene) return { ...view, scene: null };
  const clues = await data.table("clue").find({ stage_id: stage._id });
  const owned = await data.owned("player_clue", player.id).find({ clue_id: { $in: clues.map((clue) => clue._id) } });
  const ownedSlots = new Set(
    clues.filter((clue) => owned.some((row) => row.clue_id.equals(clue._id))).map((clue) => clue.slot_no),
  );
  return {
    ...view,
    scene: {
      map_file: scene.map_file,
      // Fields are listed one by one so that nothing about the clues can slip out.
      objects: scene.objects.map(({ id, x, y, kind }) => ({
        id, x, y, ...(kind ? { kind } : {}), opened: ownedSlots.has(scene.clue_binding[id] ?? 0),
      })),
    },
  };
}

export async function searchObject(data: Data, player: Player, runId: ObjectId, objectId: string, now: Date): Promise<SearchResult> {
  const attempt = () => data.transaction(async (tx): Promise<SearchResult> => {
    const run = await tx.owned("stage_run", player.id).findOne({ _id: runId });
    if (!run) throw notFound("รอบวิ่งนี้");
    if (run.ended_at) throw conflict("run_ended", "ช่วงวิ่งนี้จบแล้ว");
    const scene = await sceneOf(tx, run.stage_id);
    if (!scene?.objects.some((object) => object.id === objectId)) throw invalid("ไม่มีของชิ้นนี้ในฉาก");

    const slot = Object.hasOwn(scene.clue_binding, objectId) ? scene.clue_binding[objectId]! : null;
    const clue = slot === null ? null : await tx.table("clue").findOne({ stage_id: run.stage_id, slot_no: slot });
    if (!clue) return { found: false, already_owned: false, clue: null, spawn: null };

    const spawnAt = (index: number) =>
      index in scene.spawn_sets ? { index, set: scene.spawn_sets[index] } : null;
    const mine = await tx.owned("player_clue", player.id).findOne({ clue_id: clue._id });
    if (mine) {
      // A repeat after a lost reply gets the same obstacles again; an old clue adds none.
      const index = run.clues_this_run.findIndex((id) => id.equals(clue._id));
      return { found: true, already_owned: true, clue: clueCard(clue, mine), spawn: index < 0 ? null : spawnAt(index) };
    }
    // Changing the run first makes a simultaneous search or finish conflict and retry.
    const changed = await tx.owned("stage_run", player.id).update(
      { _id: run._id, ended_at: null }, { $push: { clues_this_run: clue._id } },
    );
    if (!changed) throw conflict("run_ended", "ช่วงวิ่งนี้จบแล้ว");
    const added = await tx.owned("player_clue", player.id).insert({
      user_id: player.id, clue_id: clue._id, source: "found", price: 0, attempt_id: null,
    });
    await updateAchievements(tx, player.id, ["clues_found"], now);
    return { found: true, already_owned: false, clue: clueCard(clue, added), spawn: spawnAt(changed.clues_this_run.length - 1) };
  });
  return attempt().catch((error: unknown) => (isDuplicate(error) ? attempt() : Promise.reject(error)));
}

export type RunEnd = "door" | "hearts_empty" | "skipped";

export async function finishRun(data: Data, player: Player, runId: ObjectId, reason: RunEnd, now: Date): Promise<{ stage_id: string; run_completed: true }> {
  return data.transaction(async (tx) => {
    const runs = tx.owned("stage_run", player.id);
    const run = await runs.findOne({ _id: runId });
    if (!run) throw notFound("รอบวิ่งนี้");
    if (run.end_reason === "abandoned") throw conflict("run_ended", "มีการเริ่มฉากใหม่แล้ว");
    if (!run.ended_at) {
      const ended = await runs.update({ _id: runId, ended_at: null }, { $set: { end_reason: reason, ended_at: now } });
      if (!ended) throw new ApiError(409, "run_ended", "ช่วงวิ่งนี้จบแล้ว");
      await tx.owned("player_stage", player.id).update(
        { stage_id: run.stage_id },
        { $set: { run_completed: true }, $setOnInsert: { passed_at: null, best_stars: 0, rounds_finished: 0 } },
        { upsert: true },
      );
    }
    return { stage_id: run.stage_id.toHexString(), run_completed: true };
  });
}
