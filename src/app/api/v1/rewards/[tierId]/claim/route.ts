import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";
import { claimReward } from "@/server/rewards/campaigns";

export const POST = route({ access: "play", limit: LIMITS.claim }, ({ data, player, id, now }) =>
  claimReward(data, player, id("tierId"), now));
