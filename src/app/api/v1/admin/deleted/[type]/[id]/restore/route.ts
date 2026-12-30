import { restore, restoreBody } from "@/server/admin/deleted";
import { route } from "@/server/http/route";

export const POST = route({ access: "admin", body: restoreBody }, ({ data, player, body, id, param, now }) =>
  restore(data, player, param("type"), id(), body, now));
