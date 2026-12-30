import { createCampaign, createCampaignBody, listCampaigns } from "@/server/admin/campaigns";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, url }) =>
  listCampaigns(data, url));
export const POST = route({ access: "admin", body: createCampaignBody }, ({ data, player, body, now }) =>
  createCampaign(data, player, body, now));
