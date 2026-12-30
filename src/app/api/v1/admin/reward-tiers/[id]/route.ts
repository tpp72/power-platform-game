import { deleteTier, editTier, editTierBody } from "@/server/admin/campaigns";
import { reasonBody } from "@/server/admin/common";
import { route } from "@/server/http/route";

export const PATCH = route({ access: "admin", body: editTierBody }, ({ data, player, body, id, now }) =>
  editTier(data, player, id(), body, now));
export const DELETE = route({ access: "admin", body: reasonBody }, ({ data, player, body, id, now }) =>
  deleteTier(data, player, id(), body.reason, now));
