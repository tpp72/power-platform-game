import { getClaim } from "@/server/admin/claims";
import { route } from "@/server/http/route";

export const GET = route({ access: "admin" }, ({ data, id }) =>
  getClaim(data, id()));
