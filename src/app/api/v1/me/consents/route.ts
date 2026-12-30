import { acceptTerms, consentBody } from "@/server/account/me";
import { route } from "@/server/http/route";

export const POST = route({ access: "write", body: consentBody }, ({ data, player, body, now }) =>
  acceptTerms(data, player, body.terms_version, now));
