import { z } from "zod";
import { invalid } from "@/server/http/errors";
import { LIMITS } from "@/server/http/rate-limit";
import { route } from "@/server/http/route";
import { leaderboard } from "@/server/ranking/leaderboard";

const period = z.enum(["week", "month", "all"]);

export const GET = route({ access: "optional", limit: LIMITS.leaderboard }, ({ data, player, url, now }) => {
  const parsed = period.safeParse(url.searchParams.get("period") ?? "week");
  if (!parsed.success) throw invalid("period ต้องเป็น week, month หรือ all");
  return leaderboard(data, player, parsed.data, url.searchParams.get("world"), now);
});
