import "server-only";
import type { Filter, ObjectId } from "mongodb";
import type { Player } from "../auth/player.ts";
import { emailsOf } from "../data/accounts.ts";
import type { RewardClaim } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { conflict, notFound } from "../http/errors.ts";
import { audit, choiceParam, idParam, page } from "./common.ts";
import { getPlayer } from "./players.ts";

const STATUSES = ["pending", "approved", "rejected", "delivered", "cancelled"] as const;
const MAX_EXPORT = 10_000;

async function claimFilter(data: Data, url: URL): Promise<Filter<RewardClaim>> {
  const [status, campaign] = [choiceParam(url, "status", STATUSES), idParam(url, "campaign_id")];
  const tiers = campaign ? await data.table("reward_tier").withDeleted().find({ campaign_id: campaign }, { projection: { _id: 1 } }) : null;
  return { ...(status ? { status } : {}), ...(tiers ? { tier_id: { $in: tiers.map((tier) => tier._id) } } : {}) };
}

async function describe(data: Data, claims: RewardClaim[]) {
  const [tiers, players] = await Promise.all([
    data.table("reward_tier").withDeleted().find({ _id: { $in: claims.map((claim) => claim.tier_id) } }),
    data.table("user_profile").withDeleted().find({ _id: { $in: claims.map((claim) => claim.user_id) } }),
  ]);
  const campaigns = await data.table("campaign").withDeleted().find({ _id: { $in: tiers.map((tier) => tier.campaign_id) } });
  const tierOf = new Map(tiers.map((row) => [String(row._id), row]));
  const playerOf = new Map(players.map((row) => [String(row._id), row]));
  const campaignOf = new Map(campaigns.map((row) => [String(row._id), row]));
  return claims.map((claim) => {
    const tier = tierOf.get(String(claim.tier_id));
    const player = playerOf.get(String(claim.user_id));
    return {
      id: claim._id, status: claim.status, reason: claim.reason, reviewer_id: claim.reviewer_id, claimed_at: claim.claimed_at,
      delivered_at: claim.delivered_at, tier_id: claim.tier_id, required_level: tier?.required_level ?? null, reward_type: tier?.reward_type ?? null,
      campaign_id: tier?.campaign_id ?? null, campaign_name: (tier && campaignOf.get(String(tier.campaign_id))?.name) ?? "",
      user_id: claim.user_id, nickname: player?.nickname ?? "", player_status: player?.deleted_at ? "deleted" as const : (player?.status ?? null),
      auth_user_id: player && !player.deleted_at ? player.auth_user_id : null,
    };
  });
}
/** The link to the sign-in account is only for looking up emails here. */
const shown = <T extends { auth_user_id: unknown }>(row: T): Omit<T, "auth_user_id"> => {
  const { auth_user_id, ...rest } = row;
  void auth_user_id;
  return rest;
};

export const listClaims = async (data: Data, url: URL) =>
  page(data.table("reward_claim"), await claimFilter(data, url), url, async (claims) => (await describe(data, claims)).map(shown));

async function load(data: Data, id: ObjectId): Promise<RewardClaim> {
  const claim = await data.table("reward_claim").findOne({ _id: id });
  if (!claim) throw notFound("คำขอนี้");
  return claim;
}
/** Puts the player's point history and signals next to the request. */
export async function getClaim(data: Data, id: ObjectId) {
  const claim = await load(data, id);
  const [row] = await describe(data, [claim]);
  return { ...shown(row!), player: row!.auth_user_id ? await getPlayer(data, claim.user_id) : null };
}

export async function decideClaim(data: Data, actor: Player, id: ObjectId, decision: "approve" | "reject" | "deliver", reason: string | null, now: Date) {
  await data.transaction(async (tx) => {
    const claim = await load(tx, id);
    const from = decision === "deliver" ? "approved" : "pending";
    if (claim.status !== from) throw conflict("wrong_status", decision === "deliver" ? "ต้องอนุมัติก่อนส่งมอบ" : "คำขอนี้ตัดสินไปแล้ว");
    if (decision === "approve") {
      const player = await tx.table("user_profile").findOne({ _id: claim.user_id });
      if (player?.status !== "active") throw conflict("not_eligible", "ผู้เล่นถูกระงับหรือลบบัญชีแล้ว");
    }
    const change = {
      approve: { status: "approved", reviewer_id: actor.id }, reject: { status: "rejected", reviewer_id: actor.id, reason },
      deliver: { status: "delivered", delivered_at: now },
    }[decision];
    await tx.table("reward_claim").update({ _id: id, status: from }, { $set: change });
    if (decision === "reject") {
      // The place and the code go back for the next player.
      await tx.table("reward_tier").withDeleted().update({ _id: claim.tier_id }, { $inc: { claimed_count: -1 } });
      await tx.table("reward_code").update({ claim_id: id }, { $set: { claim_id: null } });
    }
    await audit(tx, actor, now, { action: `reward_claim.${decision}`, table: "reward_claim", id, before: { status: from }, after: change, reason });
  });
  return getClaim(data, id);
}

/** Text starting with these would run as a formula when the file is opened in Excel. */
const cell = (value: unknown): string => {
  const text = value instanceof Date ? value.toISOString() : String(value ?? "");
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};
/** A list for sending rewards out. Contains emails, never codes, and every download is recorded. */
export async function exportClaims(data: Data, actor: Player, url: URL, now: Date): Promise<Response> {
  const claims = await data.table("reward_claim").find(await claimFilter(data, url), { sort: { claimed_at: 1 }, limit: MAX_EXPORT + 1 });
  if (claims.length > MAX_EXPORT) throw conflict("wrong_status", `ส่งออกได้ครั้งละไม่เกิน ${MAX_EXPORT} รายการ เลือกกิจกรรมหรือสถานะก่อน`);
  const rows = await describe(data, claims);
  const emails = await emailsOf(data, rows.flatMap((row) => row.auth_user_id ?? []));
  const table = [
    ["claim_id", "campaign", "level", "reward_type", "nickname", "email", "status", "claimed_at", "delivered_at"],
    ...rows.map((row) => [
      row.id, row.campaign_name, row.required_level, row.reward_type, row.nickname, emails.get(row.auth_user_id ?? "") ?? "",
      row.status, row.claimed_at, row.delivered_at,
    ]),
  ];
  await audit(data, actor, now, {
    action: "reward_claim.export", table: "reward_claim", id: null,
    after: { rows: rows.length, campaign_id: url.searchParams.get("campaign_id"), status: url.searchParams.get("status") },
  });
  return new Response(`\uFEFF${table.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename="reward-claims-${now.toISOString().slice(0, 10)}.csv"`,
    },
  });
}
