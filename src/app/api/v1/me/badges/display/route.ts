import { displayBadges, displayBody } from "@/server/account/badges";
import { route } from "@/server/http/route";

export const PUT = route({ access: "write", body: displayBody }, ({ data, player, body }) =>
  displayBadges(data, player, body.badge_ids));
