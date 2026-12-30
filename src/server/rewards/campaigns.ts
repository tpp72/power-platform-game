import "server-only";
import type { ObjectId } from "mongodb";
import type { CampaignView, CurrentCampaigns, RewardTierView, RewardView } from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import type { Badge, Campaign, RewardClaim, RewardTier } from "../data/rows.ts";
import { isDuplicate, type Data } from "../data/table.ts";
import { badgeView } from "../game/attempts.ts";
import { ApiError, conflict, forbidden, notFound } from "../http/errors.ts";
import { giveBadge } from "../scoring/achievements.ts";
import { decryptCode } from "./codes.ts";

type Reason = NonNullable<NonNullable<RewardTierView["my"]>["reason"]>;

async function pointsBefore(data: Data, userId: ObjectId, at: Date): Promise<number> {
  const [sum] = await data.owned("point_ledger", userId).aggregate<{ points: number }>(
    { effective_at: { $lt: at } }, [{ $group: { _id: null, points: { $sum: "$points" } } }],
  );
  return sum?.points ?? 0;
}

interface Standing { atStart: number; atEnd: number }
const standing = async (data: Data, player: Player, campaign: Campaign): Promise<Standing> => ({
  atStart: await pointsBefore(data, player.id, campaign.starts_at),
  atEnd: await pointsBefore(data, player.id, campaign.ends_at),
});

/** Why this player may not claim, or null when they may. Quota is checked separately. */
function refusal(player: Player, campaign: Campaign, tier: RewardTier, points: Standing): Reason | null {
  const { profile } = player;
  if (profile.is_guest) return "guest";
  if (profile.role !== "player") return "staff";
  if (profile.status !== "active") return "suspended";
  if (!profile.email_verified) return "email_unverified";
  if (points.atEnd < tier.required_points) return "level_not_reached";
  if (!campaign.count_existing && points.atStart >= tier.required_points) return "reached_before_start";
  return campaign.status === "paused" ? "paused" : null;
}

async function campaignView(data: Data, player: Player | null, campaign: Campaign, now: Date): Promise<CampaignView> {
  const tiers = await data.table("reward_tier").find({ campaign_id: campaign._id }, { sort: { required_points: 1 } });
  const badges = await badgesOf(data, tiers);
  const claims = player ? await data.owned("reward_claim", player.id).find({ tier_id: { $in: tiers.map((tier) => tier._id) } }) : [];
  const points = player ? await standing(data, player, campaign) : null;
  return {
    id: campaign._id.toHexString(), name: campaign.name, starts_at: campaign.starts_at.toISOString(),
    ends_at: campaign.ends_at.toISOString(), claim_until: campaign.claim_until.toISOString(), count_existing: campaign.count_existing,
    phase: campaign.status === "paused" ? "paused" : now < campaign.ends_at ? "running" : "claiming",
    tiers: tiers.map((tier) => {
      const claim = claims.find((row) => row.tier_id.equals(tier._id));
      const remaining = Math.max(0, tier.quota - tier.claimed_count);
      const reason = player && points ? (refusal(player, campaign, tier, points) ?? (remaining ? null : "sold_out")) : null;
      return {
        id: tier._id.toHexString(), required_level: tier.required_level, required_points: tier.required_points,
        reward_type: tier.reward_type, badge: tierBadgeView(badges, tier), quota: tier.quota, remaining,
        my: player && { claim_status: claim?.status ?? null, can_claim: !claim && !reason, reason: claim ? null : reason },
      };
    }),
  };
}

const badgesOf = (data: Data, tiers: RewardTier[]): Promise<Badge[]> =>
  data.table("badge").withDeleted().find({ _id: { $in: tiers.flatMap((tier) => tier.badge_id ?? []) } });
const tierBadgeView = (badges: Badge[], tier: RewardTier) => {
  const badge = badges.find((row) => tier.badge_id?.equals(row._id));
  return badge ? badgeView(badge) : null;
};

/** Opening and closing follow the server clock, so no job has to run on time. */
export async function currentCampaigns(data: Data, player: Player | null, now: Date): Promise<CurrentCampaigns> {
  const open = await data.table("campaign").find(
    { status: { $in: ["published", "paused", "closed"] }, starts_at: { $lte: now }, claim_until: { $gt: now } }, { sort: { starts_at: -1 } },
  );
  const views = await Promise.all(open.map(async (campaign) => ({ campaign, view: await campaignView(data, player, campaign, now) })));
  const running = views.find(({ campaign }) => campaign.ends_at > now && campaign.status !== "closed");
  return { campaign: running?.view ?? null, claiming: views.filter((row) => row !== running).map((row) => row.view) };
}

const REFUSALS: Record<Reason, () => ApiError> = {
  guest: () => forbidden("signup_required", "สมัครสมาชิกก่อนรับรางวัล"),
  staff: () => forbidden("not_eligible", "ทีมงานรับรางวัลไม่ได้"),
  suspended: () => forbidden("suspended", "บัญชีนี้ถูกระงับ"),
  email_unverified: () => forbidden("email_unverified", "ยืนยันอีเมลก่อนรับรางวัล"),
  level_not_reached: () => forbidden("not_eligible", "แต้มยังไม่ถึง Level ที่กำหนด", { reason: "level_not_reached" }),
  reached_before_start: () => forbidden("not_eligible", "ถึง Level นี้ก่อนกิจกรรมเริ่ม", { reason: "reached_before_start" }),
  paused: () => conflict("campaign_paused", "กิจกรรมพักชั่วคราว"),
  sold_out: () => conflict("sold_out", "สิทธิ์เต็มแล้ว"),
};

export async function claimReward(data: Data, player: Player, tierId: ObjectId, now: Date): Promise<RewardView> {
  const claim = () => data.transaction(async (tx) => {
    const claims = tx.owned("reward_claim", player.id);
    const existing = await claims.findOne({ tier_id: tierId });
    if (existing) return existing;
    const tier = await tx.table("reward_tier").findOne({ _id: tierId });
    const campaign = tier && (await tx.table("campaign").findOne({ _id: tier.campaign_id }));
    if (!tier || !campaign || campaign.status === "draft" || campaign.starts_at > now) throw notFound("รางวัลนี้");
    if (campaign.claim_until <= now) throw conflict("campaign_over", "หมดเขตรับรางวัลแล้ว");
    const reason = refusal(player, campaign, tier, await standing(tx, player, campaign));
    if (reason) throw REFUSALS[reason]();

    const taken = await tx.table("reward_tier").update(
      { _id: tierId, $expr: { $lt: ["$claimed_count", "$quota"] } }, { $inc: { claimed_count: 1 } },
    );
    if (!taken) throw REFUSALS.sold_out();
    const instant = tier.reward_type === "in_game";
    const row = await claims.insert({
      tier_id: tierId, user_id: player.id, status: instant ? "delivered" : "pending", reviewer_id: null, reason: null,
      claimed_at: now, delivered_at: instant ? now : null,
    });
    if (instant && tier.badge_id) await giveBadge(tx, player.id, tier.badge_id, "reward", now);
    if (tier.reward_type === "digital_code") {
      const code = await tx.table("reward_code").update({ tier_id: tierId, claim_id: null }, { $set: { claim_id: row._id } });
      if (!code) throw REFUSALS.sold_out(); // fewer codes than the quota: the whole claim is undone
    }
    return row;
  });
  const row = await claim().catch((error: unknown) => (isDuplicate(error) ? claim() : Promise.reject(error)));
  return (await rewardViews(data, [row]))[0]!;
}

export const myRewards = async (data: Data, player: Player): Promise<{ rewards: RewardView[] }> =>
  ({ rewards: await rewardViews(data, await data.owned("reward_claim", player.id).find({}, { sort: { claimed_at: -1 } })) });

/** `claims` must already belong to the caller: approved ones reveal their code. */
async function rewardViews(data: Data, claims: RewardClaim[]): Promise<RewardView[]> {
  const tiers = await data.table("reward_tier").withDeleted().find({ _id: { $in: claims.map((claim) => claim.tier_id) } });
  const revealed = claims.filter((claim) => claim.status === "approved" || claim.status === "delivered").map((claim) => claim._id);
  const [campaigns, badges, codes] = await Promise.all([
    data.table("campaign").withDeleted().find({ _id: { $in: tiers.map((tier) => tier.campaign_id) } }),
    badgesOf(data, tiers),
    data.table("reward_code").find({ claim_id: { $in: revealed } }),
  ]);
  return claims.flatMap((claim) => {
    const tier = tiers.find((row) => row._id.equals(claim.tier_id));
    if (!tier) return [];
    const code = codes.find((row) => row.claim_id?.equals(claim._id));
    return [{
      id: claim._id.toHexString(), tier_id: tier._id.toHexString(),
      campaign_name: campaigns.find((row) => row._id.equals(tier.campaign_id))?.name ?? "",
      reward_type: tier.reward_type, badge: tierBadgeView(badges, tier), status: claim.status, reason: claim.reason,
      claimed_at: claim.claimed_at.toISOString(), delivered_at: claim.delivered_at?.toISOString() ?? null,
      code: code ? decryptCode(code.code_encrypted) : null,
    }];
  });
}
