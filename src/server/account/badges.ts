import "server-only";
import { z } from "zod";
import type { MyAchievements } from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import type { Data } from "../data/table.ts";
import { badgeView } from "../game/attempts.ts";
import { invalid, parseHexId } from "../http/errors.ts";
import { tierBadge, TIERS, tierTarget } from "../scoring/achievements.ts";

export async function myAchievements(data: Data, player: Player): Promise<MyAchievements> {
  const [all, mine, earned] = await Promise.all([
    data.table("achievement").withDeleted().find({ status: { $ne: "draft" } }, { sort: { created_at: 1, _id: 1 } }),
    data.owned("user_achievement", player.id).find(),
    data.owned("user_badge", player.id).find({}, { sort: { received_at: -1 } }),
  ]);
  const progressOf = new Map(mine.map((row) => [row.achievement_id.toHexString(), row]));
  // A retired achievement stays visible only to players who earned a tier of it.
  const shown = all.filter((row) =>
    (row.status === "published" && !row.deleted_at) || progressOf.get(row._id.toHexString())?.tier);
  const badges = await data.table("badge").withDeleted().find({
    _id: { $in: [...shown.flatMap((row) => TIERS.map((tier) => tierBadge(row, tier))), ...earned.map((row) => row.badge_id)] },
  });
  const badgeOf = new Map(badges.map((badge) => [badge._id.toHexString(), badgeView(badge)]));
  const viewOf = (id: { toHexString(): string }) =>
    badgeOf.get(id.toHexString()) ?? { id: id.toHexString(), name: "", description: "", image_file: null };
  return {
    achievements: shown.map((row) => {
      const own = progressOf.get(row._id.toHexString());
      const had = own?.tier ? TIERS.indexOf(own.tier) : -1;
      return {
        id: row._id.toHexString(), name: row.name, metric: row.metric, progress: own?.progress ?? 0, tier: own?.tier ?? null,
        tiers: TIERS.map((tier, i) => ({ tier, target: tierTarget(row, tier), reached: i <= had, badge: viewOf(tierBadge(row, tier)) })),
      };
    }),
    badges: earned.map((row) => ({
      ...viewOf(row.badge_id), source: row.source, received_at: row.received_at.toISOString(), display_slot: row.display_slot,
    })),
  };
}

export const displayBody = z.strictObject({ badge_ids: z.array(z.string()).max(3) });

/** Shows these badges on the profile, in this order. */
export async function displayBadges(data: Data, player: Player, badgeIds: string[]): Promise<MyAchievements> {
  const ids = badgeIds.map(parseHexId);
  if (new Set(badgeIds.map((id) => id.toLowerCase())).size !== ids.length) throw invalid("เลือก Badge ซ้ำกัน");
  await data.transaction(async (tx) => {
    const mine = tx.owned("user_badge", player.id);
    if ((await mine.count({ badge_id: { $in: ids } })) !== ids.length) throw invalid("เลือกได้เฉพาะ Badge ที่ได้รับแล้ว");
    await mine.updateMany({ display_slot: { $ne: null } }, { $set: { display_slot: null } });
    for (const [i, badge_id] of ids.entries()) await mine.update({ badge_id }, { $set: { display_slot: i + 1 } });
  });
  return myAchievements(data, player);
}
