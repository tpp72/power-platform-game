import { route } from "@/server/http/route";
import { currentCampaigns } from "@/server/rewards/campaigns";

export const GET = route({ access: "optional" }, ({ data, player, now }) => currentCampaigns(data, player, now));
