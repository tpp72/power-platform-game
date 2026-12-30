import { listStaff } from "@/server/admin/players";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data }) =>
  listStaff(data));
