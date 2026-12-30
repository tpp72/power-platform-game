import { startGuest } from "@/server/auth/guest";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

export const POST = route({ access: "optional", limit: LIMITS.guest }, ({ data, player, request, now }) =>
  startGuest(data, player, request.headers, now));
