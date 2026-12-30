import { openStep } from "@/server/game/attempts";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

export const POST = route({ access: "play", limit: LIMITS.step }, ({ data, player, id, stepNo, now }) =>
  openStep(data, player, id(), stepNo(), now));
