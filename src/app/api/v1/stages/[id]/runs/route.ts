import { startRun } from "@/server/game/runs";
import { route } from "@/server/http/route";

export const POST = route({ access: "play" }, ({ data, player, id, now }) => startRun(data, player, id(), now));
