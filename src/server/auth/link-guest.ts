import "server-only";
import type { Data } from "../data/table.ts";

/**
 * Points the Guest's profile at the new account. The player id stays the same, so points never move.
 * An account that already has a profile keeps it, and the Guest's rows are left for the hourly clean-up.
 */
export async function linkGuest(data: Data, guestAuthId: string, authUserId: string, emailVerified: boolean): Promise<boolean> {
  if (guestAuthId === authUserId) return false;
  return data.transaction(async (tx) => {
    const profiles = tx.table("user_profile");
    if (await profiles.withDeleted().findOne({ auth_user_id: authUserId })) return false;
    const moved = await profiles.update(
      { auth_user_id: guestAuthId, is_guest: true },
      { $set: { auth_user_id: authUserId, is_guest: false, guest_expires_at: null, email_verified: emailVerified } },
    );
    return moved !== null;
  });
}
