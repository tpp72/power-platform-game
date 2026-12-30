import { listImports, uploadImport } from "@/server/admin/imports";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, url }) =>
  listImports(data, url));
export const POST = route({ access: "editor" }, ({ data, player, request, now }) =>
  uploadImport(data, player, request, now));
