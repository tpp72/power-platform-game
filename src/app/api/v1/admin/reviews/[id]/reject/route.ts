import { commentBody, review } from "@/server/admin/missions";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor", body: commentBody }, ({ data, player, body, id, now }) =>
  review(data, player, id(), "reject", body.comment, now));
