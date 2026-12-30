import { exportMe } from "@/server/account/privacy";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";

export const POST = route({ access: "read", limit: LIMITS.account }, ({ data, player, now }) => exportMe(data, player, now));
