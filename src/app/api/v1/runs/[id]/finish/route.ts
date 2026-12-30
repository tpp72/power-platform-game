import { z } from "zod";
import { finishRun } from "@/server/game/runs";
import { route } from "@/server/http/route";

const body = z.strictObject({ reason: z.enum(["door", "hearts_empty", "skipped"]) });

export const POST = route({ access: "play", body }, ({ data, player, id, body, now }) =>
  finishRun(data, player, id(), body.reason, now));
