import "server-only";
import { createProfile } from "../auth/player.ts";
import { findByEmail } from "../data/accounts.ts";
import type { UserProfile } from "../data/rows.ts";
import type { Data } from "../data/table.ts";

/** Gives the first Admin their role from the command line. After that, roles are changed at /admin/roles. */
export async function grantRole(data: Data, email: string, role: UserProfile["role"], now: Date): Promise<UserProfile["role"]> {
  const authUserId = await findByEmail(data, email.trim().toLowerCase());
  if (!authUserId) throw new Error("ไม่พบบัญชีนี้ ต้องสมัครในเกมก่อน");
  const user = await data.db.collection("user").findOne({ email: email.trim().toLowerCase() }, { projection: { emailVerified: 1 } });
  if (role !== "player" && !user?.emailVerified) throw new Error("บัญชีนี้ยังไม่ได้ยืนยันอีเมล");
  const profile = (await data.table("user_profile").withDeleted().findOne({ auth_user_id: authUserId }))
    ?? (await createProfile(data, authUserId, { guest: false, emailVerified: Boolean(user?.emailVerified) }));
  if (profile.deleted_at || profile.is_guest) throw new Error("บัญชีนี้ถูกลบหรือเป็น Guest");
  await data.transaction(async (tx) => {
    await tx.table("user_profile").update({ _id: profile._id }, { $set: { role } });
    await tx.table("audit_log").insert({
      actor_id: null, action: "player.role", target: { collection: "user_profile", id: profile._id },
      old_value: { role: profile.role }, new_value: { role }, reason: "ตั้งจากคำสั่ง admin:grant", at: now,
    });
  });
  return profile.role;
}
