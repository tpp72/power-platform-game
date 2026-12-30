import { listAudit } from "@/server/admin/rules";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, url }) =>
  listAudit(data, url));
