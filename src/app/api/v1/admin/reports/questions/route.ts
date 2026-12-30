import { questionReport } from "@/server/admin/reports";
import { route } from "@/server/http/route";

export const GET = route({ access: "editor" }, ({ data, url, now }) =>
  questionReport(data, url, now));
