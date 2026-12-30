import { z } from "zod";
import { saveDraft } from "@/server/game/attempts";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

const body = z.strictObject({ draft: z.record(z.string(), z.unknown()) });

export const PUT = route({ access: "play", limit: LIMITS.draft, body }, ({ data, player, id, stepNo, body, now }) =>
  saveDraft(data, player, id(), stepNo(), body.draft, now));
