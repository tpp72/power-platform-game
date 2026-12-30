import { importedSteps } from "@/server/admin/imports";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, url }) =>
  importedSteps(data, url));
