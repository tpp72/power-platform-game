import { route } from "@/server/http/route";
import { submitMission } from "@/server/admin/missions";

export const POST = route({ access: "editor" }, ({ data, player, id, now }) =>
  submitMission(data, player, id(), now));
