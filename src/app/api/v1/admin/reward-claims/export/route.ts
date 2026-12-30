import { exportClaims } from "@/server/admin/claims";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, player, url, now }) =>
  exportClaims(data, player, url, now));
