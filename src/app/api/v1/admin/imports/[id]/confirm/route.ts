import { decideImport } from "@/server/admin/imports";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor" }, ({ data, player, id, now }) =>
  decideImport(data, player, id(), "confirm", now));
