import { reasonBody } from "@/server/admin/common";
import { retireContent } from "@/server/admin/content";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor", body: reasonBody }, ({ data, player, param, id, body, now }) =>
  retireContent(data, player, param("resource"), id(), body.reason, now));
