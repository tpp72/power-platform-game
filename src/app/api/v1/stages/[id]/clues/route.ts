import { stageClues } from "@/server/game/stages";
import { route } from "@/server/http/route";

export const GET = route({ access: "read" }, ({ data, player, id, now }) => stageClues(data, player, id(), now));
