import { playtest, playtestBody } from "@/server/admin/missions";
import { route } from "@/server/http/route";

export const POST = route({ access: "editor", body: playtestBody }, ({ data, body, id }) =>
  playtest(data, id(), body.step_no, body.answer));
