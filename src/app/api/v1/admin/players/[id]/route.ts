import { getPlayer, setPlayer, statusBody } from "@/server/admin/players";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, id }) =>
  getPlayer(data, id()));
export const PATCH = route({ access: "admin", body: statusBody }, ({ data, player, body, id, now }) =>
  setPlayer(data, player, id(), { status: body.status }, body.reason, now));
