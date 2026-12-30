import { listDeleted } from "@/server/admin/deleted";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, url }) =>
  listDeleted(data, url));
