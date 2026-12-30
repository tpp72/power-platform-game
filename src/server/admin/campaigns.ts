import "server-only";
import type { ObjectId } from "mongodb";
import { z } from "zod";
import type { Player } from "../auth/player.ts";
import type { Campaign, RewardTier } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { currentRules } from "../game/stages.ts";
import { ApiError, conflict, invalid, notFound } from "../http/errors.ts";
import { decryptCode, encryptCode } from "../rewards/codes.ts";
import { audit, choiceParam, idField, page, pick, timeField, view } from "./common.ts";

const CLAIM_DAYS_MS = 7 * 86_400_000;

const name = z.string().trim().min(1).max(200);
export const createCampaignBody = z.strictObject({
  name, starts_at: timeField, ends_at: timeField,
  /** Left out: seven days after the end. */
  claim_until: timeField.optional(), count_existing: z.boolean().default(false),
});
export const editCampaignBody = z.strictObject({
  name, starts_at: timeField, ends_at: timeField, claim_until: timeField, count_existing: z.boolean(),
}).partial().refine((body) => Object.keys(body).length > 0, "ไม่มีข้อมูลที่จะแก้");
const tierFields = z.strictObject({
  required_level: z.int().min(1).max(100), reward_type: z.enum(["in_game", "digital_code", "physical"]),
  badge_id: idField.nullable(), quota: z.int().min(1).max(100_000),
});
export const createTierBody = tierFields.partial({ badge_id: true });
export const editTierBody = tierFields.partial().refine((body) => Object.keys(body).length > 0, "ไม่มีข้อมูลที่จะแก้");
export const codesBody = z.strictObject({ codes: z.array(z.string().trim().min(1).max(200)).min(1).max(1000) });
export const CODES_BODY_BYTES = 512 * 1024;

function checkDates(row: Pick<Campaign, "starts_at" | "ends_at" | "claim_until">): void {
  if (row.starts_at >= row.ends_at) throw invalid("วันเริ่มต้องมาก่อนวันจบ");
  if (row.claim_until < row.ends_at) throw invalid("วันหมดเขตรับต้องไม่ก่อนวันจบ");
}
async function load(data: Data, id: ObjectId): Promise<Campaign> {
  const campaign = await data.table("campaign").findOne({ _id: id });
  if (!campaign) throw notFound("กิจกรรมนี้");
  return campaign;
}
/** Everything that depends on other campaigns goes through this row, so that two changes at once cannot both pass. */
const lockSchedule = (tx: Data) => tx.table("system_lock").update({ name: "campaign_schedule" }, { $inc: { version: 1 } });

async function checkOverlap(tx: Data, campaign: Pick<Campaign, "_id" | "starts_at" | "ends_at">): Promise<void> {
  const other = await tx.table("campaign").findOne({
    _id: { $ne: campaign._id }, status: { $in: ["published", "paused", "closed"] },
    starts_at: { $lt: campaign.ends_at }, ends_at: { $gt: campaign.starts_at },
  });
  if (other) {
    throw conflict("schedule_overlap", `ช่วงเวลาซ้อนกับกิจกรรม ${other.name}`, { campaign_id: other._id, starts_at: other.starts_at, ends_at: other.ends_at });
  }
}
const freeCodes = (tx: Data, tierId: ObjectId) => tx.table("reward_code").count({ tier_id: tierId, claim_id: null });

export async function getCampaign(data: Data, id: ObjectId) {
  const campaign = await load(data, id);
  const tiers = await data.table("reward_tier").find({ campaign_id: id }, { sort: { required_level: 1 } });
  return { ...view(campaign), tiers: await Promise.all(tiers.map((tier) => tierView(data, tier))) };
}
const tierView = async (data: Data, tier: RewardTier) =>
  ({ ...view(tier), codes_free: tier.reward_type === "digital_code" ? await freeCodes(data, tier._id) : null });

export function listCampaigns(data: Data, url: URL) {
  const status = choiceParam(url, "status", ["draft", "published", "paused", "closed"]);
  return page(data.table("campaign"), status ? { status } : {}, url, (rows) => rows.map(view));
}

export async function createCampaign(data: Data, actor: Player, body: z.infer<typeof createCampaignBody>, now: Date) {
  const fields = { ...body, claim_until: body.claim_until ?? new Date(body.ends_at.getTime() + CLAIM_DAYS_MS) };
  checkDates(fields);
  const id = await data.transaction(async (tx) => {
    const row = await tx.table("campaign").insert({ ...fields, status: "draft" });
    await audit(tx, actor, now, { action: "campaign.create", table: "campaign", id: row._id, after: fields });
    return row._id;
  });
  return getCampaign(data, id);
}

/** A draft is free to change. Once published, only what cannot disappoint a player: a later end or claim date, and the name. */
export async function editCampaign(data: Data, actor: Player, id: ObjectId, body: z.infer<typeof editCampaignBody>, now: Date) {
  await data.transaction(async (tx) => {
    const old = await load(tx, id);
    const change: Partial<Campaign> = { ...body };
    // Moving the end keeps the days for claiming, unless a claim date was given.
    if (change.ends_at && !change.claim_until) {
      change.claim_until = new Date(change.ends_at.getTime() + old.claim_until.getTime() - old.ends_at.getTime());
    }
    const next = { ...old, ...change };
    checkDates(next);
    if (old.status !== "draft") {
      const fixed = (["starts_at", "count_existing"] as const).filter((field) => body[field] !== undefined && Number(body[field]) !== Number(old[field]));
      if (fixed.length) throw conflict("wrong_status", "เผยแพร่แล้วเปลี่ยนช่องนี้ไม่ได้", { fields: fixed });
      if (next.ends_at < old.ends_at || next.claim_until < old.claim_until) throw conflict("wrong_status", "เผยแพร่แล้วขยายเวลาได้อย่างเดียว");
      if (next.ends_at > old.ends_at) {
        if (old.status === "closed" || old.ends_at <= now) throw conflict("wrong_status", "กิจกรรมจบแล้ว ขยายวันจบไม่ได้");
        await lockSchedule(tx);
        await checkOverlap(tx, next);
      }
    }
    await tx.table("campaign").update({ _id: id }, { $set: change });
    await audit(tx, actor, now, { action: "campaign.edit", table: "campaign", id, before: pick(old, change), after: change });
  });
  return getCampaign(data, id);
}

/** Fixes the points each level needs today, so that later rule changes do not move the goal. */
async function publish(tx: Data, campaign: Campaign, now: Date): Promise<Partial<Campaign>> {
  if (campaign.status !== "draft") throw conflict("wrong_status", "เผยแพร่ได้เฉพาะร่าง");
  if (campaign.ends_at <= now) throw invalid("วันจบผ่านไปแล้ว");
  // Starting in the past would count levels that were reached before anyone could know.
  const starts_at = campaign.starts_at < now ? now : campaign.starts_at;
  await lockSchedule(tx);
  await checkOverlap(tx, { ...campaign, starts_at });
  const tiers = await tx.table("reward_tier").find({ campaign_id: campaign._id });
  const problems = tiers.length ? [] : ["ต้องมีรางวัลอย่างน้อย 1 อย่าง"];
  const { levels } = await currentRules(tx, now);
  for (const tier of tiers) {
    const level = levels.find((row) => row.level === tier.required_level);
    if (!level) problems.push(`ไม่มี Level ${tier.required_level} ในกติกาปัจจุบัน`);
    else await tx.table("reward_tier").update({ _id: tier._id }, { $set: { required_points: level.min_points } });
    problems.push(...(await tierProblems(tx, tier)));
  }
  if (problems.length) throw new ApiError(422, "content_invalid", "กิจกรรมยังไม่พร้อมเผยแพร่", { problems });
  return { status: "published", starts_at };
}
async function tierProblems(tx: Data, tier: RewardTier): Promise<string[]> {
  if (tier.reward_type === "in_game" && !(tier.badge_id && (await tx.table("badge").findOne({ _id: tier.badge_id, status: "published" })))) {
    return [`รางวัล Level ${tier.required_level} ต้องเลือก Badge ที่เผยแพร่แล้ว`];
  }
  if (tier.reward_type !== "digital_code") return [];
  const free = await freeCodes(tx, tier._id);
  const needed = tier.quota - tier.claimed_count;
  return free < needed ? [`รางวัล Level ${tier.required_level} มีโค้ด ${free} แต่ต้องใช้ ${needed}`] : [];
}

const wrong = (message: string) => conflict("wrong_status", message);
export const CAMPAIGN_ACTIONS = {
  publish,
  /** Takes back a campaign that nobody has seen yet. */
  unpublish: async (_tx, campaign, now) => {
    if (campaign.status !== "published" || campaign.starts_at <= now) throw wrong("ถอนได้เฉพาะกิจกรรมที่เผยแพร่แล้วแต่ยังไม่เริ่ม");
    return { status: "draft" };
  },
  pause: async (_tx, campaign) => {
    if (campaign.status !== "published") throw wrong("พักได้เฉพาะกิจกรรมที่เผยแพร่อยู่");
    return { status: "paused" };
  },
  resume: async (_tx, campaign) => {
    if (campaign.status !== "paused") throw wrong("กิจกรรมนี้ไม่ได้พักอยู่");
    return { status: "published" };
  },
  /** Ends it now. Players who already qualify may claim until the same date as before. */
  close: async (_tx, campaign, now) => {
    if (campaign.status !== "published" && campaign.status !== "paused") throw wrong("กิจกรรมนี้ไม่ได้เปิดอยู่");
    if (campaign.starts_at >= now) throw wrong("กิจกรรมยังไม่เริ่ม ใช้ถอนกลับเป็นร่างแทน");
    if (campaign.ends_at <= now) throw wrong("กิจกรรมจบแล้ว");
    return { status: "closed", ends_at: now };
  },
} satisfies Record<string, (tx: Data, campaign: Campaign, now: Date) => Promise<Partial<Campaign>>>;

export async function campaignAction(data: Data, actor: Player, id: ObjectId, action: string, now: Date) {
  if (!Object.hasOwn(CAMPAIGN_ACTIONS, action)) throw notFound("คำสั่งนี้");
  await data.transaction(async (tx) => {
    const old = await load(tx, id);
    const change = await CAMPAIGN_ACTIONS[action as keyof typeof CAMPAIGN_ACTIONS](tx, old, now);
    await tx.table("campaign").update({ _id: id }, { $set: change });
    await audit(tx, actor, now, { action: `campaign.${action}`, table: "campaign", id, before: pick(old, change), after: change });
  });
  return getCampaign(data, id);
}

/** Codes of a deleted reward are set aside with it, so the same codes can be used for another one. */
const dropCodes = (tx: Data, tierIds: ObjectId[], actor: Player, now: Date) =>
  tx.table("reward_code").updateMany({ tier_id: { $in: tierIds }, claim_id: null }, { $set: { deleted_at: now, deleted_by: actor.id } });

export async function deleteCampaign(data: Data, actor: Player, id: ObjectId, reason: string, now: Date) {
  await data.transaction(async (tx) => {
    if ((await load(tx, id)).status !== "draft") throw wrong("ลบได้เฉพาะร่าง");
    const tiers = await tx.table("reward_tier").find({ campaign_id: id });
    await dropCodes(tx, tiers.map((tier) => tier._id), actor, now);
    await tx.table("campaign").update({ _id: id }, { $set: { deleted_at: now, deleted_by: actor.id } });
    await audit(tx, actor, now, { action: "campaign.delete", table: "campaign", id, reason });
  });
  return { ok: true };
}

// ---- Rewards of a campaign ----
async function checkTier(tx: Data, tier: Pick<RewardTier, "required_level" | "reward_type" | "badge_id">, now: Date): Promise<number> {
  const level = (await currentRules(tx, now)).levels.find((row) => row.level === tier.required_level);
  if (!level) throw invalid("ไม่มี Level นี้ในกติกาปัจจุบัน", { field: "required_level" });
  if ((tier.reward_type === "in_game") !== (tier.badge_id !== null)) throw invalid("ของในเกมต้องเลือก Badge ส่วนรางวัลอื่นไม่ใช้ Badge", { field: "badge_id" });
  if (tier.badge_id && !(await tx.table("badge").findOne({ _id: tier.badge_id }))) throw invalid("ไม่มี Badge นี้", { field: "badge_id" });
  return level.min_points;
}
async function loadTier(tx: Data, id: ObjectId): Promise<{ tier: RewardTier; campaign: Campaign }> {
  const tier = await tx.table("reward_tier").findOne({ _id: id });
  if (!tier) throw notFound("รางวัลนี้");
  return { tier, campaign: await load(tx, tier.campaign_id) };
}
/** Conflicts with the campaign being published at the same moment. */
const touchCampaign = (tx: Data, id: ObjectId) => tx.table("campaign").update({ _id: id }, { $set: {} });

export async function createTier(data: Data, actor: Player, campaignId: ObjectId, body: z.infer<typeof createTierBody>, now: Date) {
  return data.transaction(async (tx) => {
    if ((await load(tx, campaignId)).status !== "draft") throw wrong("เพิ่มรางวัลได้เฉพาะตอนเป็นร่าง");
    await touchCampaign(tx, campaignId);
    const fields = { ...body, badge_id: body.badge_id ?? null };
    const required_points = await checkTier(tx, fields, now);
    const tier = await tx.table("reward_tier").insert({ campaign_id: campaignId, ...fields, required_points, claimed_count: 0 });
    await audit(tx, actor, now, { action: "reward_tier.create", table: "reward_tier", id: tier._id, after: { campaign_id: campaignId, ...fields } });
    return tierView(tx, tier);
  });
}

export async function editTier(data: Data, actor: Player, id: ObjectId, body: z.infer<typeof editTierBody>, now: Date) {
  return data.transaction(async (tx) => {
    const { tier: old, campaign } = await loadTier(tx, id);
    let change: Partial<RewardTier> = body;
    if (campaign.status === "draft") {
      await touchCampaign(tx, campaign._id);
      const next = { ...old, ...body };
      change = { ...body, required_points: await checkTier(tx, next, now) };
      if (old.reward_type === "digital_code" && next.reward_type !== "digital_code") await dropCodes(tx, [id], actor, now);
    } else {
      if (Object.keys(body).join() !== "quota" || body.quota! < old.quota) throw wrong("เผยแพร่แล้วเพิ่มจำนวนสิทธิ์ได้อย่างเดียว");
      if (campaign.claim_until <= now) throw wrong("หมดเขตรับรางวัลแล้ว");
      const problems = await tierProblems(tx, { ...old, ...body });
      if (problems.length) throw new ApiError(422, "content_invalid", "นำเข้าโค้ดเพิ่มก่อน", { problems });
    }
    const tier = (await tx.table("reward_tier").update({ _id: id }, { $set: change }))!;
    await audit(tx, actor, now, { action: "reward_tier.edit", table: "reward_tier", id, before: pick(old, change), after: change });
    return tierView(tx, tier);
  });
}

export async function deleteTier(data: Data, actor: Player, id: ObjectId, reason: string, now: Date) {
  await data.transaction(async (tx) => {
    const { campaign } = await loadTier(tx, id);
    if (campaign.status !== "draft") throw wrong("ลบรางวัลได้เฉพาะตอนเป็นร่าง");
    await touchCampaign(tx, campaign._id);
    await dropCodes(tx, [id], actor, now);
    await tx.table("reward_tier").update({ _id: id }, { $set: { deleted_at: now, deleted_by: actor.id } });
    await audit(tx, actor, now, { action: "reward_tier.delete", table: "reward_tier", id, reason });
  });
  return { ok: true };
}

/** Stores codes encrypted. Neither the answer nor the audit log ever repeats one: a repeated code is named by its line. */
export async function addCodes(data: Data, actor: Player, id: ObjectId, codes: string[], now: Date) {
  const firstLine = new Map<string, number>();
  const repeated = codes.flatMap((code, i) => {
    if (firstLine.has(code)) return [i + 1];
    firstLine.set(code, i + 1);
    return [];
  });
  if (repeated.length) throw conflict("duplicate", "มีโค้ดซ้ำในรายการ", { lines: repeated });
  return data.transaction(async (tx) => {
    const { tier } = await loadTier(tx, id);
    if (tier.reward_type !== "digital_code") throw invalid("รางวัลนี้ไม่ใช้โค้ด");
    await lockSchedule(tx);
    // Encryption gives a different text every time, so the database cannot spot a repeated code by itself.
    const stored = await tx.table("reward_code").find({}, { projection: { code_encrypted: 1 } });
    const used = stored.flatMap((row) => firstLine.get(decryptCode(row.code_encrypted)) ?? []);
    if (used.length) throw conflict("duplicate", "มีโค้ดที่เคยนำเข้าแล้ว", { lines: used.sort((a, b) => a - b) });
    await tx.table("reward_code").insertMany(codes.map((code) => ({ tier_id: id, code_encrypted: encryptCode(code), claim_id: null })));
    await audit(tx, actor, now, { action: "reward_code.import", table: "reward_tier", id, after: { added: codes.length } });
    return tierView(tx, tier);
  });
}
