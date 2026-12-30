import { route } from "@/server/http/route";
import { pointHistory } from "@/server/ranking/points";

export const GET = route({ access: "read" }, ({ data, player, url, now }) =>
  pointHistory(data, player, url.searchParams.get("cursor"), now));
