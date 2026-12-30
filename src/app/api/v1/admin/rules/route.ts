import { addRules, listRules, rulesBody } from "@/server/admin/rules";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, now }) =>
  listRules(data, now));
export const POST = route({ access: "admin", body: rulesBody }, ({ data, player, body, now }) =>
  addRules(data, player, body, now));
