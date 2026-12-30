import { z } from "zod";
import { searchObject } from "@/server/game/runs";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

const body = z.strictObject({ object_id: z.string().min(1).max(100) });

export const POST = route({ access: "play", limit: LIMITS.search, body }, ({ data, player, id, body, now }) =>
  searchObject(data, player, id(), body.object_id, now));
