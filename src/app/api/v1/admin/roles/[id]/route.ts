import { roleBody, setPlayer } from "@/server/admin/players";
import { route } from "@/server/http/route";

export const PATCH = route({ access: "admin", body: roleBody }, ({ data, player, body, id, now }) =>
  setPlayer(data, player, id(), { role: body.role }, body.reason, now));
