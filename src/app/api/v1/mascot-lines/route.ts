import { route } from "@/server/http/route";

export const GET = route({ access: "public" }, async ({ data }) => ({
  lines: (await data.table("mascot_line").find({ status: "published" })).map(({ moment, mood, body }) => ({ moment, mood, body })),
}));
