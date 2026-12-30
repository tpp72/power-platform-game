import { finishRound } from "@/server/game/attempts";
import { route } from "@/server/http/route";

export const POST = route({ access: "play" }, ({ data, player, id, now }) => finishRound(data, player, id(), now));
