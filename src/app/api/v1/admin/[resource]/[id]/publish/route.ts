import { publishContent } from "@/server/admin/content";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor" }, ({ data, player, param, id, now }) =>
  publishContent(data, player, param("resource"), id(), now));
