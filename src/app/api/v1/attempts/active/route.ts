import { activeAttempts } from "@/server/game/attempts";
import { route } from "@/server/http/route";

export const GET = route({ access: "read" }, ({ data, player, now }) => activeAttempts(data, player, now));
