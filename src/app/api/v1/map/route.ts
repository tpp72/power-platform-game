import { gameMap } from "@/server/game/stages";
import { route } from "@/server/http/route";

export const GET = route({ access: "read" }, ({ data, player }) => gameMap(data, player));
