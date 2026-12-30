import { createContent, listContent } from "@/server/admin/content";
import { route } from "@/server/http/route";
import { z } from "zod";

/** worlds, stages, scenes, clues, cutscenes, mascot-lines, achievements and badges. */
export const GET = route({ access: "editor" }, ({ data, player, param, url }) =>
  listContent(data, player, param("resource"), url));
export const POST = route({ access: "editor", body: z.unknown() }, ({ data, player, param, body, now }) =>
  createContent(data, player, param("resource"), body, now));
