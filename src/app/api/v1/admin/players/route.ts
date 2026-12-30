import { listPlayers } from "@/server/admin/players";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, url }) =>
  listPlayers(data, url));
