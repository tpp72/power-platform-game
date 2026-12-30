import { z } from "zod";
import { submitStep } from "@/server/game/attempts";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

const key = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const body = z.strictObject({ answer: z.record(key, z.union([z.string().max(1000), z.number()])).nullable() });

export const POST = route({ access: "play", limit: LIMITS.step, body }, ({ data, player, id, stepNo, body, now }) =>
  submitStep(data, player, id(), stepNo(), body.answer, now));
