import { route } from "@/server/http/route";
import { stageReport } from "@/server/admin/reports";

export const GET = route({ access: "editor" }, ({ data, url, now }) =>
  stageReport(data, url, now));
