import { anomalies } from "@/server/admin/reports";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, url, now }) =>
  anomalies(data, url, now));
