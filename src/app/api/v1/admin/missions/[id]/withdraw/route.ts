import { route } from "@/server/http/route";
import { withdrawMission } from "@/server/admin/missions";

export const POST = route({ access: "editor" }, ({ data, player, id, now }) =>
  withdrawMission(data, player, id(), now));
