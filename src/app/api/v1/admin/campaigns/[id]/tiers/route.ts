import { createTier, createTierBody } from "@/server/admin/campaigns";
import { route } from "@/server/http/route";

export const POST = route({ access: "admin", body: createTierBody }, ({ data, player, body, id, now }) =>
  createTier(data, player, id(), body, now));
