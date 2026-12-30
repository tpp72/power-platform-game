import { listReviews } from "@/server/admin/missions";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, player, url }) =>
  listReviews(data, player, url));
