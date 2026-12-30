import { z } from "zod";
import { buyClue } from "@/server/game/attempts";
import { route } from "@/server/http/route";

const body = z.strictObject({ slot_no: z.int().min(1).max(3) });

export const POST = route({ access: "play", body }, ({ data, player, id, body, now }) =>
  buyClue(data, player, id(), body.slot_no, now));
