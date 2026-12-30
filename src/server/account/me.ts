import "server-only";
import { z } from "zod";
import type { LevelProgress, Me, Settings } from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import { hasConsent } from "../auth/player.ts";
import { TERMS_VERSION } from "../auth/config.ts";
import type { UserProfile } from "../data/rows.ts";
import { isDuplicate, type Data } from "../data/table.ts";
import { badgeView } from "../game/attempts.ts";
import { currentRules } from "../game/stages.ts";
import { conflict, invalid } from "../http/errors.ts";
import { levelFor, nextLevel } from "../scoring/score.ts";
import { checkNickname } from "./nickname.ts";
import { DEFAULT_SETTINGS, settingsPatch } from "./settings.ts";

export async function levelProgress(data: Data, player: Player, now: Date): Promise<LevelProgress> {
  const [stats, rules] = await Promise.all([data.owned("user_stats", player.id).findOne({}), currentRules(data, now)]);
  const total = stats?.total_points ?? 0;
  const level = levelFor(rules.levels, total);
  const next = nextLevel(rules.levels, total);
  return {
    total_points: total, level: level.level, level_name: level.name,
    next: next && { level: next.level, name: next.name, min_points: next.min_points, points_needed: next.min_points - total },
  };
}

export async function getMe(data: Data, player: Player, now: Date): Promise<Me> {
  const { profile } = player;
  const [progress, accepted, shown] = await Promise.all([
    levelProgress(data, player, now), hasConsent(data, player.id),
    data.owned("user_badge", player.id).find({ display_slot: { $ne: null } }, { sort: { display_slot: 1 } }),
  ]);
  const badges = await data.table("badge").withDeleted().find({ _id: { $in: shown.map((row) => row.badge_id) } });
  return {
    id: player.id.toHexString(), nickname: profile.nickname, avatar: profile.avatar, role: profile.role, status: profile.status,
    settings: { ...DEFAULT_SETTINGS, ...(profile.settings as Partial<Settings>) },
    is_guest: profile.is_guest, guest_expires_at: profile.guest_expires_at?.toISOString() ?? null,
    email: player.email, email_verified: profile.email_verified,
    consent: { required_version: TERMS_VERSION, accepted }, ...progress,
    badges: shown.flatMap((row) => badges.filter((badge) => badge._id.equals(row.badge_id)).map(badgeView)),
  };
}

export const updateMeBody = z.strictObject({
  nickname: z.string().max(200).optional(),
  avatar: z.string().regex(/^[a-z0-9_-]{1,40}$/).nullable().optional(),
  settings: settingsPatch.optional(),
}).refine((body) => Object.keys(body).length > 0, "ไม่มีข้อมูลที่จะแก้");

const NICKNAME_MESSAGES = {
  length: "ชื่อเล่นต้องยาว 3 ถึง 20 ตัวอักษร",
  characters: "ชื่อเล่นใช้ได้เฉพาะตัวอักษร ตัวเลข เว้นวรรค และ _ - .",
  banned: "ชื่อเล่นนี้มีคำที่ใช้ไม่ได้",
};

export async function updateMe(data: Data, player: Player, body: z.infer<typeof updateMeBody>, now: Date): Promise<Me> {
  const change: Record<string, unknown> = {};
  if (body.nickname !== undefined) {
    const checked = checkNickname(body.nickname);
    if ("problem" in checked) throw invalid(NICKNAME_MESSAGES[checked.problem], { field: "nickname", problem: checked.problem });
    Object.assign(change, { nickname: checked.nickname, nickname_key: checked.key });
  }
  if (body.avatar !== undefined) change.avatar = body.avatar;
  for (const [key, value] of Object.entries(body.settings ?? {})) change[`settings.${key}`] = value;
  let profile: UserProfile | null;
  try {
    profile = await data.table("user_profile").update({ _id: player.id }, { $set: change });
  } catch (error) {
    if (isDuplicate(error)) throw conflict("nickname_taken", "ชื่อเล่นนี้มีคนใช้แล้ว");
    throw error;
  }
  return getMe(data, { ...player, profile: profile ?? player.profile }, now);
}

export const consentBody = z.strictObject({ terms_version: z.string() });

export async function acceptTerms(data: Data, player: Player, version: string, now: Date): Promise<Me> {
  if (version !== TERMS_VERSION) throw conflict("consent_required", "ข้อกำหนดมีเวอร์ชันใหม่ กรุณาอ่านอีกครั้ง", { terms_version: TERMS_VERSION });
  const accept = () => data.owned("consent", player.id).update(
    { terms_version: version },
    // The first acceptance is the one that counts, so repeating it does not move the time.
    { $set: { withdrawn_at: null }, $setOnInsert: { accepted_at: now } },
    { upsert: true },
  );
  await accept().catch((error: unknown) => (isDuplicate(error) ? accept() : Promise.reject(error)));
  return getMe(data, player, now);
}
