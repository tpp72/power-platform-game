import { createMission, createMissionBody, listMissions, MISSION_BODY_BYTES } from "@/server/admin/missions";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, url }) =>
  listMissions(data, url));
export const POST = route({ access: "editor", body: createMissionBody, maxBody: MISSION_BODY_BYTES }, ({ data, player, body, now }) =>
  createMission(data, player, body, now));
