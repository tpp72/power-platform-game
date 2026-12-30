import { addCodes, CODES_BODY_BYTES, codesBody } from "@/server/admin/campaigns";
import { route } from "@/server/http/route";

export const POST = route({ access: "admin", body: codesBody, maxBody: CODES_BODY_BYTES }, ({ data, player, body, id, now }) =>
  addCodes(data, player, id(), body.codes, now));
