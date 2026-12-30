import { ApiError } from "@/server/http/errors";
import { LIMITS } from "@/server/http/rate-limit";
import { confirmSecondStep } from "@/server/auth/auth";
import { route } from "@/server/http/route";
import { z } from "zod";

const body = z.union([
  z.strictObject({ code: z.string().regex(/^\d{6}$/) }), z.strictObject({ backup_code: z.string().trim().min(6).max(40) }),
]);

/** Confirms the second step for a session that started without it, such as a Google or Microsoft sign-in. */
export const POST = route({ access: "staff", limit: LIMITS.secondStep, body }, async ({ request, player, body }) => {
  const cookies = await confirmSecondStep(request.headers, "code" in body ? { totp: body.code } : { backup: body.backup_code });
  if (!cookies) throw invalidCode();
  player.cookies = cookies;
  return { ok: true };
});
const invalidCode = () => new ApiError(422, "wrong_code", "รหัสไม่ถูกต้องหรือหมดอายุ");
