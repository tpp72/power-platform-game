import { campaignAction } from "@/server/admin/campaigns";
import { route } from "@/server/http/route";

/** publish, unpublish, pause, resume or close. */
export const POST = route({ access: "admin" }, ({ data, player, id, param, now }) =>
  campaignAction(data, player, id(), param("action"), now));
