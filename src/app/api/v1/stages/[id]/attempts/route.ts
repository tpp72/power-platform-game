import { startAttempt } from "@/server/game/attempts";
import { route } from "@/server/http/route";

export const POST = route({ access: "play" }, ({ data, player, id, now }) => startAttempt(data, player, id(), now));
