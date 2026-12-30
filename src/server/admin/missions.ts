import "server-only";
import { BSON, type ObjectId } from "mongodb";
import { z } from "zod";
import type { Player } from "../auth/player.ts";
import type { Mission, MissionStep, MissionVersion, Stage } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { gradeOrRefuse } from "../game/attempts.ts";
import { MIN_MISSIONS, playableVersions } from "../game/stages.ts";
import { missionProblems, stepProblems } from "../grading/steps.ts";
import { ApiError, conflict, forbidden, invalid, notFound } from "../http/errors.ts";
import { safeObject, safeValue } from "../http/safe-json.ts";
import { audit, choiceParam, idField, idParam, page, pick, view } from "./common.ts";

const MAX_VERSION_BYTES = 2 * 1024 * 1024;
export const MISSION_BODY_BYTES = 2 * 1024 * 1024;

// Drafts may be unfinished, so only the outline is checked here. `problems` lists what is still wrong.
const step = z.strictObject({
  step_no: z.int().min(1).max(15), type: z.enum(["place", "set", "formula", "fix", "choose"]),
  difficulty: z.enum(["easy", "medium", "hard"]), time_limit_s: z.int().min(10).max(600),
  public_data: safeObject, grading_data: safeObject,
});
const content = {
  start_canvas: safeValue, dataset: safeValue,
  steps: z.array(step).max(15).refine((steps) => new Set(steps.map((s) => s.step_no)).size === steps.length, "เลขขั้นซ้ำกัน"),
};
const title = z.string().trim().min(1).max(200);
export const createMissionBody = z.strictObject({ stage_id: idField, title, ...content }).partial({ start_canvas: true, dataset: true, steps: true });
export const editMissionBody = z.strictObject({ title, ...content, base_updated_at: z.iso.datetime({ offset: true }) }).partial()
  .refine((body) => Object.keys(body).some((key) => key !== "base_updated_at"), "ไม่มีข้อมูลที่จะแก้");
export const playtestBody = z.strictObject({
  step_no: z.int(), answer: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,60}$/), z.union([z.string().max(1000), z.number()])),
});
export const commentBody = z.strictObject({ comment: z.string().trim().min(3).max(2000) });

const STATUSES = ["draft", "in_review", "published", "retired"] as const;
/** Work on a version that rules someone out as its reviewer. */
const WRITING = ["mission.create", "mission.edit"];

const problemsOf = (version: MissionVersion, stage: Stage): string[] => missionProblems(version.steps as MissionStep[], stage.step_count);
const checkSize = (value: object) => {
  if (BSON.calculateObjectSize(value) > MAX_VERSION_BYTES) throw invalid("ภารกิจใหญ่เกิน 2 MB");
};

async function load(data: Data, id: ObjectId): Promise<{ mission: Mission; stage: Stage; versions: MissionVersion[] }> {
  const mission = await data.table("mission").findOne({ _id: id });
  if (!mission) throw notFound("ภารกิจนี้");
  const stage = await data.table("stage").withDeleted().findOne({ _id: mission.stage_id });
  if (!stage) throw new ApiError(500, "server_error", "ภารกิจนี้ไม่มีด่าน");
  return { mission, stage, versions: await data.table("mission_version").find({ mission_id: id }, { sort: { version_no: -1 } }) };
}
const openVersion = (versions: MissionVersion[]) => versions.find((v) => v.status === "draft" || v.status === "in_review") ?? null;

export async function listMissions(data: Data, url: URL) {
  const [stageId, status] = [idParam(url, "stage_id"), choiceParam(url, "status", STATUSES)];
  const inStatus = status ? await data.table("mission_version").find({ status }, { projection: { mission_id: 1 } }) : null;
  return page(
    data.table("mission"),
    { ...(stageId ? { stage_id: stageId } : {}), ...(inStatus ? { _id: { $in: inStatus.map((v) => v.mission_id) } } : {}) },
    url,
    async (missions) => {
      const versions = await data.table("mission_version").find(
        { mission_id: { $in: missions.map((m) => m._id) } },
        { sort: { version_no: -1 }, projection: { mission_id: 1, version_no: 1, status: 1, author_id: 1, updated_at: 1 } },
      );
      return missions.map((mission) => ({
        ...view(mission), versions: versions.filter((v) => v.mission_id.equals(mission._id)).map(view),
      }));
    },
  );
}

/** Includes solutions: only the back office may call this. */
export async function getMission(data: Data, id: ObjectId) {
  const { mission, stage, versions } = await load(data, id);
  const notes = await data.table("audit_log").find(
    { "target.id": { $in: versions.map((v) => v._id) }, action: "mission.reject" }, { sort: { at: -1 }, limit: 20 },
  );
  return {
    ...view(mission), step_count: stage.step_count,
    versions: versions.map((v) => ({ ...view(v), problems: v.status === "draft" || v.status === "in_review" ? problemsOf(v, stage) : [] })),
    review_notes: notes.map((n) => ({ version_id: n.target.id, comment: n.reason, reviewer_id: n.actor_id, at: n.at })),
  };
}

export async function createMission(data: Data, actor: Player, body: z.infer<typeof createMissionBody>, now: Date) {
  const { stage_id, title, start_canvas = {}, dataset = {}, steps = [] } = body;
  checkSize({ start_canvas, dataset, steps });
  const id = await data.transaction(async (tx) => {
    if (!(await tx.table("stage").findOne({ _id: stage_id }))) throw notFound("ด่านนี้");
    const mission = await tx.table("mission").insert({ stage_id, title, current_version_id: null });
    const version = await tx.table("mission_version").insert({
      mission_id: mission._id, version_no: 1, start_canvas, dataset, steps, status: "draft", author_id: actor.id, reviewer_id: null,
    });
    await audit(tx, actor, now, { action: "mission.create", table: "mission_version", id: version._id, after: { title, start_canvas, dataset, steps } });
    return mission._id;
  });
  return getMission(data, id);
}

/** Changes the open draft. A mission without one gets a new version, and players keep the published one meanwhile. */
export async function editMission(data: Data, actor: Player, id: ObjectId, body: z.infer<typeof editMissionBody>, now: Date) {
  const { title, base_updated_at, ...change } = body;
  checkSize(change);
  await data.transaction(async (tx) => {
    const { mission, versions } = await load(tx, id);
    if (title !== undefined && title !== mission.title) {
      await tx.table("mission").update({ _id: id }, { $set: { title } });
      await audit(tx, actor, now, { action: "mission.rename", table: "mission", id, before: { title: mission.title }, after: { title } });
    }
    if (!Object.keys(change).length) return;
    const open = openVersion(versions);
    if (open?.status === "in_review") throw conflict("wrong_status", "ภารกิจนี้รอตรวจอยู่ ต้องถอนกลับมาเป็นร่างก่อน");
    const base = open ?? versions[0];
    if (!base) throw new ApiError(500, "server_error", "ภารกิจนี้ไม่มีเวอร์ชัน");
    if (base_updated_at && new Date(base_updated_at).getTime() !== base.updated_at.getTime()) {
      throw conflict("stale", "มีคนแก้ภารกิจนี้ไปแล้ว โหลดใหม่ก่อนแก้", { updated_at: base.updated_at });
    }
    let versionId = base._id;
    if (open) await tx.table("mission_version").update({ _id: open._id, status: "draft" }, { $set: { ...change, author_id: actor.id } });
    else {
      const { start_canvas, dataset, steps } = { ...base, ...change };
      versionId = (await tx.table("mission_version").insert({
        mission_id: id, version_no: base.version_no + 1, start_canvas, dataset, steps, status: "draft", author_id: actor.id, reviewer_id: null,
      }))._id;
    }
    await audit(tx, actor, now, { action: "mission.edit", table: "mission_version", id: versionId, before: pick(base, change), after: change });
  });
  return getMission(data, id);
}

/** Tries an answer against the newest version without storing anything. */
export async function playtest(data: Data, id: ObjectId, stepNo: number, answer: z.infer<typeof playtestBody>["answer"]) {
  const { versions } = await load(data, id);
  const found = versions[0]?.steps.find((s) => s.step_no === stepNo);
  if (!found) throw notFound("ขั้นนี้");
  const problems = stepProblems(found);
  if (problems.length) throw new ApiError(422, "content_invalid", "ขั้นนี้ยังเขียนไม่ครบ จึงทดลองไม่ได้", { problems });
  const is_correct = gradeOrRefuse(found, answer);
  return { step_no: stepNo, is_correct, solution_canvas: found.grading_data.solution_canvas ?? null, explanation: found.grading_data.explanation ?? null };
}

export async function submitMission(data: Data, actor: Player, id: ObjectId, now: Date) {
  await data.transaction(async (tx) => {
    const { stage, versions } = await load(tx, id);
    const open = openVersion(versions);
    if (open?.status !== "draft") throw conflict("wrong_status", "ไม่มีร่างให้ส่งตรวจ");
    const problems = problemsOf(open, stage);
    if (problems.length) throw new ApiError(422, "content_invalid", "ภารกิจยังไม่พร้อมส่งตรวจ", { problems });
    await tx.table("mission_version").update({ _id: open._id, status: "draft" }, { $set: { status: "in_review" } });
    await audit(tx, actor, now, { action: "mission.submit", table: "mission_version", id: open._id, before: { status: "draft" }, after: { status: "in_review" } });
  });
  return getMission(data, id);
}

export async function withdrawMission(data: Data, actor: Player, id: ObjectId, now: Date) {
  await data.transaction(async (tx) => {
    const open = openVersion((await load(tx, id)).versions);
    if (open?.status !== "in_review") throw conflict("wrong_status", "ภารกิจนี้ไม่ได้รอตรวจอยู่");
    await tx.table("mission_version").update({ _id: open._id }, { $set: { status: "draft" } });
    await audit(tx, actor, now, { action: "mission.withdraw", table: "mission_version", id: open._id, before: { status: "in_review" }, after: { status: "draft" } });
  });
  return getMission(data, id);
}

/** Takes a mission out of the draw. Rounds being played and old results are not affected. */
export async function retireMission(data: Data, actor: Player, id: ObjectId, reason: string, now: Date) {
  await data.transaction(async (tx) => {
    const { mission, stage } = await load(tx, id);
    if (!mission.current_version_id) throw conflict("wrong_status", "ภารกิจนี้ไม่ได้เผยแพร่อยู่");
    // Touching the stage makes two retirements at once conflict, so together they cannot empty it.
    await tx.table("stage").update({ _id: stage._id }, { $set: {} });
    const playable = (await playableVersions(tx, stage._id)).length;
    if (playable === MIN_MISSIONS) {
      throw conflict("stage_minimum", `ด่านต้องมีภารกิจอย่างน้อย ${MIN_MISSIONS} ชุด เผยแพร่ชุดใหม่ก่อนเลิกใช้ชุดนี้`);
    }
    await tx.table("mission_version").update({ _id: mission.current_version_id }, { $set: { status: "retired" } });
    await tx.table("mission").update({ _id: id }, { $set: { current_version_id: null } });
    await audit(tx, actor, now, { action: "mission.retire", table: "mission", id, before: { current_version_id: mission.current_version_id }, reason });
  });
  return getMission(data, id);
}

export async function deleteMission(data: Data, actor: Player, id: ObjectId, reason: string, now: Date) {
  await data.transaction(async (tx) => {
    const { mission } = await load(tx, id);
    if (mission.current_version_id) throw conflict("wrong_status", "ต้องเลิกใช้ภารกิจก่อนลบ");
    await tx.table("mission").update({ _id: id }, { $set: { deleted_at: now, deleted_by: actor.id } });
    await audit(tx, actor, now, { action: "mission.delete", table: "mission", id, reason });
  });
  return { ok: true };
}

// ---- Reviews ----
async function writersOf(data: Data, versionIds: ObjectId[]): Promise<Map<string, Set<string>>> {
  const entries = await data.table("audit_log").find(
    { "target.id": { $in: versionIds }, action: { $in: WRITING } }, { projection: { target: 1, actor_id: 1 } },
  );
  const writers = new Map<string, Set<string>>();
  for (const { target, actor_id } of entries) {
    const key = String(target.id);
    writers.set(key, (writers.get(key) ?? new Set()).add(String(actor_id)));
  }
  return writers;
}

export function listReviews(data: Data, actor: Player, url: URL) {
  return page(data.table("mission_version"), { status: "in_review" }, url, async (versions) => {
    const [missions, writers] = await Promise.all([
      data.table("mission").find({ _id: { $in: versions.map((v) => v.mission_id) } }), writersOf(data, versions.map((v) => v._id)),
    ]);
    return versions.flatMap((v) => {
      const mission = missions.find((m) => m._id.equals(v.mission_id));
      return mission ? [{
        id: v._id, mission_id: mission._id, stage_id: mission.stage_id, title: mission.title, version_no: v.version_no,
        author_id: v.author_id, submitted_at: v.updated_at,
        can_review: !v.author_id.equals(actor.id) && !writers.get(String(v._id))?.has(String(actor.id)),
      }] : [];
    });
  });
}

/** Approves or returns a version. Nobody who wrote any part of it may decide. */
export async function review(data: Data, actor: Player, versionId: ObjectId, decision: "approve" | "reject", comment: string | null, now: Date) {
  const missionId = await data.transaction(async (tx) => {
    const version = await tx.table("mission_version").findOne({ _id: versionId });
    if (!version) throw notFound("เวอร์ชันนี้");
    if (version.status !== "in_review") throw conflict("wrong_status", "เวอร์ชันนี้ไม่ได้รอตรวจอยู่");
    const writers = (await writersOf(tx, [versionId])).get(String(versionId));
    if (version.author_id.equals(actor.id) || writers?.has(String(actor.id))) throw forbidden("own_work", "ตรวจงานที่ตนเองเขียนหรือแก้ไม่ได้");
    const { mission, stage } = await load(tx, version.mission_id);

    if (decision === "reject") {
      await tx.table("mission_version").update({ _id: versionId }, { $set: { status: "draft" } });
    } else {
      // The solutions are played through once more: the stage may have changed since the version was submitted.
      const problems = problemsOf(version, stage);
      if (problems.length) throw new ApiError(422, "content_invalid", "ทำตามเฉลยแล้วไม่ผ่านครบ", { problems });
      if (mission.current_version_id) {
        await tx.table("mission_version").update({ _id: mission.current_version_id }, { $set: { status: "retired" } });
      }
      await tx.table("mission_version").update({ _id: versionId }, { $set: { status: "published", reviewer_id: actor.id } });
      await tx.table("mission").update({ _id: mission._id }, { $set: { current_version_id: versionId } });
    }
    await audit(tx, actor, now, {
      action: `mission.${decision}`, table: "mission_version", id: versionId, before: { status: "in_review" },
      after: { status: decision === "approve" ? "published" : "draft" }, reason: comment,
    });
    return mission._id;
  });
  return getMission(data, missionId);
}
