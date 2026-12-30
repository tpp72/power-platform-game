import { getMe, updateMe, updateMeBody } from "@/server/account/me";
import { deleteMe } from "@/server/account/privacy";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

export const GET = route({ access: "read" }, ({ data, player, now }) => getMe(data, player, now));
export const PATCH = route({ access: "write", limit: LIMITS.account, body: updateMeBody }, ({ data, player, body, now }) =>
  updateMe(data, player, body, now));
export const DELETE = route({ access: "read", limit: LIMITS.account }, ({ data, player, now }) => deleteMe(data, player, now));
