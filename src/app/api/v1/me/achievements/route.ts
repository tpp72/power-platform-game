import { myAchievements } from "@/server/account/badges";
import { route } from "@/server/http/route";

export const GET = route({ access: "read" }, ({ data, player }) => myAchievements(data, player));
