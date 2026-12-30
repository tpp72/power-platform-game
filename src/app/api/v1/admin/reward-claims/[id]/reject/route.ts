import { decideClaim } from "@/server/admin/claims";
import { reasonBody } from "@/server/admin/common";
import { route } from "@/server/http/route";

export const POST = route({ access: "admin", body: reasonBody }, ({ data, player, body, id, now }) =>
  decideClaim(data, player, id(), "reject", body.reason, now));
