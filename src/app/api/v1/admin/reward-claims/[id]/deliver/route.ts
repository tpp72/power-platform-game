import { decideClaim } from "@/server/admin/claims";
import { route } from "@/server/http/route";

export const POST = route({ access: "admin" }, ({ data, player, id, now }) =>
  decideClaim(data, player, id(), "deliver", null, now));
