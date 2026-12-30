import { route } from "@/server/http/route";
import { myRewards } from "@/server/rewards/campaigns";

export const GET = route({ access: "read" }, ({ data, player }) => myRewards(data, player));
