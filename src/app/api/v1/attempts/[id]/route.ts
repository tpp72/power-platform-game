import { getAttempt } from "@/server/game/attempts";
import { route } from "@/server/http/route";

export const GET = route({ access: "read" }, ({ data, player, id, now }) => getAttempt(data, player, id(), now));
