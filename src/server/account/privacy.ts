import "server-only";
import type { Player } from "../auth/player.ts";
import { revokeSessions } from "../auth/auth.ts";
import { purgeGuest } from "../data/purge.ts";
import type { OwnedTable } from "../data/rows.ts";
import type { Data } from "../data/table.ts";

const ERASE_AFTER_DAYS = 28;
const EXPORTED: OwnedTable[] = [
  "consent", "user_stats", "player_stage", "player_clue", "stage_run", "attempt", "point_ledger",
  "leaderboard_score", "user_achievement", "user_badge", "reward_claim",
];

/** Everything stored about the player. Rows never contain solutions or reward codes. */
export async function exportMe(data: Data, player: Player, now: Date): Promise<Response> {
  const { profile, email } = player;
  const tables: Record<string, unknown> = {};
  for (const name of EXPORTED) {
    tables[name] = (await data.owned(name, player.id).withDeleted().find({}, { projection: { deleted_by: 0, reviewer_id: 0 } }));
  }
  const file = {
    exported_at: now,
    profile: {
      id: player.id, email, nickname: profile.nickname, avatar: profile.avatar, settings: profile.settings,
      email_verified: profile.email_verified, is_guest: profile.is_guest, created_at: profile.created_at,
    },
    ...tables,
  };
  return Response.json(file, {
    headers: { "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="my-game-data.json"' },
  });
}

/** A Guest is removed at once and for good. A member is hidden now and erased after 28 days. */
export async function deleteMe(data: Data, player: Player, now: Date): Promise<{ deleted: "permanently" | "scheduled"; erase_due_at: string | null }> {
  if (player.profile.is_guest) {
    await purgeGuest(player.id, now, { onRequest: true });
    return { deleted: "permanently", erase_due_at: null };
  }
  const eraseAt = new Date(now.getTime() + ERASE_AFTER_DAYS * 86_400_000);
  await data.transaction(async (tx) => {
    const gone = await tx.table("user_profile").update(
      { _id: player.id }, { $set: { deleted_at: now, deleted_by: player.id, erase_due_at: eraseAt } },
    );
    if (!gone) return; // pressed twice
    const claims = tx.owned("reward_claim", player.id);
    for (const claim of await claims.find({ status: { $in: ["pending", "approved"] } })) {
      await claims.update({ _id: claim._id }, { $set: { status: "cancelled", reason: "เจ้าของขอลบบัญชี" } });
      // An approved code may have been read already, so neither it nor its place goes to someone else.
      if (claim.status === "approved") continue;
      await tx.table("reward_code").update({ claim_id: claim._id }, { $set: { claim_id: null } });
      await tx.table("reward_tier").update({ _id: claim.tier_id, claimed_count: { $gt: 0 } }, { $inc: { claimed_count: -1 } });
    }
    await tx.table("audit_log").insert({
      actor_id: player.id, action: "account.delete", target: { collection: "user_profile", id: player.id },
      old_value: null, new_value: { erase_due_at: eraseAt }, reason: "เจ้าของบัญชีขอลบ", at: now,
    });
  });
  await revokeSessions(player.profile.auth_user_id);
  return { deleted: "scheduled", erase_due_at: eraseAt.toISOString() };
}
