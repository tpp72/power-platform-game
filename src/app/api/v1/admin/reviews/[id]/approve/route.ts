import { review } from "@/server/admin/missions";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor" }, ({ data, player, id, now }) =>
  review(data, player, id(), "approve", null, now));
