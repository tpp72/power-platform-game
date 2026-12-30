import { deleteCampaign, editCampaign, editCampaignBody, getCampaign } from "@/server/admin/campaigns";
import { reasonBody } from "@/server/admin/common";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, id }) =>
  getCampaign(data, id()));
export const PATCH = route({ access: "admin", body: editCampaignBody }, ({ data, player, body, id, now }) =>
  editCampaign(data, player, id(), body, now));
export const DELETE = route({ access: "admin", body: reasonBody }, ({ data, player, body, id, now }) =>
  deleteCampaign(data, player, id(), body.reason, now));
