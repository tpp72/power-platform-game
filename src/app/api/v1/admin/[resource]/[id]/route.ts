import { deleteContent, editContent, getContent } from "@/server/admin/content";
import { reasonBody } from "@/server/admin/common";
import { route } from "@/server/http/route";
import { z } from "zod";

export const GET = route({ access: "editor" }, ({ data, player, param, id }) =>
  getContent(data, player, param("resource"), id()));
export const PATCH = route({ access: "editor", body: z.unknown() }, ({ data, player, param, id, body, now }) =>
  editContent(data, player, param("resource"), id(), body, now));
export const DELETE = route({ access: "editor", body: reasonBody }, ({ data, player, param, id, body, now }) =>
  deleteContent(data, player, param("resource"), id(), body.reason, now));
