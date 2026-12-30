import "server-only";
import { randomBytes } from "node:crypto";
import type { ObjectId } from "mongodb";
import { DEFAULT_SETTINGS } from "../account/settings.ts";
import type { UserProfile } from "../data/rows.ts";
import { isDuplicate, type Data } from "../data/table.ts";
import { ApiError, forbidden } from "../http/errors.ts";
import { getAuth } from "./auth.ts";
import { TERMS_VERSION } from "./config.ts";

export interface Player {
  id: ObjectId; profile: UserProfile; email: string | null;
  /** Renewed session cookies to pass on, so an active player is not signed out after 7 days. */
  cookies?: string[];
}

/**
 * public: no session is read. optional: a session is used when there is one. read: signed in.
 * write: also not suspended. play: also accepted the current terms, unless a Guest.
 * staff: an Editor or Admin whose second step may still be missing. editor, admin: with the second step confirmed.
 */
export type Access = "public" | "optional" | "read" | "write" | "play" | "staff" | "editor" | "admin";
export type SignedIn = Exclude<Access, "public" | "optional">;

export const GUEST_HOURS = 24;

const unauthenticated = () => new ApiError(401, "unauthenticated", "กรุณาเข้าสู่ระบบใหม่");

/** Status and deletion are read from the database on every call, so a suspension applies at once. */
export async function requirePlayer(data: Data, headers: Headers, access: SignedIn): Promise<Player> {
  const { response: session, headers: renewed } = await (await getAuth()).api.getSession({ headers, returnHeaders: true });
  if (!session) throw unauthenticated();
  const { user } = session;
  let profile = await data.table("user_profile").withDeleted().findOne({ auth_user_id: user.id });
  if (!profile) {
    // A Guest without a profile has been cleaned up. A member gets one on the first call after signing up.
    if (user.isAnonymous) throw unauthenticated();
    profile = await createProfile(data, user.id, { guest: false, emailVerified: user.emailVerified });
  }
  if (profile.deleted_at) {
    throw forbidden("account_deleted", "บัญชีนี้ขอลบแล้ว ติดต่อผู้ดูแลเพื่อกู้คืนภายใน 28 วัน");
  }
  if (!profile.is_guest && user.emailVerified !== profile.email_verified) {
    profile = (await data.table("user_profile").update(
      { _id: profile._id }, { $set: { email_verified: user.emailVerified } },
    )) ?? profile;
  }
  if (access !== "read" && profile.status === "suspended") throw forbidden("suspended", "บัญชีนี้ถูกระงับ");
  if (access === "play" && !profile.is_guest && !(await hasConsent(data, profile._id))) {
    throw forbidden("consent_required", "กรุณายอมรับข้อกำหนดก่อนเล่น", { terms_version: TERMS_VERSION });
  }
  if (access === "staff" || access === "editor" || access === "admin") {
    if (profile.role !== "admin" && (profile.role !== "editor" || access === "admin")) throw forbidden("forbidden", "ไม่มีสิทธิ์ใช้หลังบ้านส่วนนี้");
    if (access !== "staff" && !(user.twoFactorEnabled && session.session.twoFactorVerified)) {
      throw forbidden("two_factor_required", "ยืนยันตัวตน 2 ขั้นก่อนเข้าหลังบ้าน", { enrolled: Boolean(user.twoFactorEnabled) });
    }
  }
  return { id: profile._id, profile, email: profile.is_guest ? null : user.email, cookies: renewed.getSetCookie() };
}

export async function findPlayer(data: Data, headers: Headers): Promise<Player | null> {
  if (!headers.get("cookie")) return null;
  try {
    return await requirePlayer(data, headers, "read");
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export async function hasConsent(data: Data, userId: ObjectId): Promise<boolean> {
  return (await data.owned("consent", userId).findOne({ terms_version: TERMS_VERSION, withdrawn_at: null })) !== null;
}

export async function createProfile(
  data: Data, authUserId: string, { guest, emailVerified }: { guest: boolean; emailVerified: boolean },
): Promise<UserProfile> {
  const nickname = `player-${randomBytes(5).toString("hex")}`;
  try {
    return await data.table("user_profile").insert({
      auth_user_id: authUserId, nickname, nickname_key: nickname, avatar: null, role: "player", status: "active",
      settings: { ...DEFAULT_SETTINGS }, email_verified: emailVerified, is_guest: guest,
      guest_expires_at: guest ? new Date(Date.now() + GUEST_HOURS * 3_600_000) : null,
      erase_due_at: null, erased_at: null,
    });
  } catch (error) {
    // Two first calls at once: the other one created it.
    const existing = isDuplicate(error)
      ? await data.table("user_profile").withDeleted().findOne({ auth_user_id: authUserId }) : null;
    if (existing) return existing;
    throw error;
  }
}
