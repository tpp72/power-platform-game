import { deleteMission, editMission, editMissionBody, getMission, MISSION_BODY_BYTES } from "@/server/admin/missions";
import { reasonBody } from "@/server/admin/common";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, id }) =>
  getMission(data, id()));
export const PATCH = route({ access: "editor", body: editMissionBody, maxBody: MISSION_BODY_BYTES }, ({ data, player, body, id, now }) =>
  editMission(data, player, id(), body, now));
export const DELETE = route({ access: "editor", body: reasonBody }, ({ data, player, body, id, now }) =>
  deleteMission(data, player, id(), body.reason, now));
