import { reasonBody } from "@/server/admin/common";
import { retireMission } from "@/server/admin/missions";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor", body: reasonBody }, ({ data, player, body, id, now }) =>
  retireMission(data, player, id(), body.reason, now));
