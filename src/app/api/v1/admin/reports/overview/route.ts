import { overview } from "@/server/admin/reports";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, url, now }) =>
  overview(data, url, now));
