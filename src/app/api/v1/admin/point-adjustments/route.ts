import { adjustBody, adjustPoints } from "@/server/admin/players";
import { route } from "@/server/http/route";

export const POST = route({ access: "admin", body: adjustBody }, ({ data, player, body, now }) =>
  adjustPoints(data, player, body, now));
