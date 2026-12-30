import "server-only";
import type { Me } from "../../shared/api-types.ts";
import { getMe } from "../account/me.ts";
import type { Data } from "../data/table.ts";
import { getAuth } from "./auth.ts";
import { createProfile, type Player } from "./player.ts";

/** Gives a new visitor a temporary account. Someone already signed in simply gets their own profile. */
export async function startGuest(data: Data, player: Player | null, headers: Headers, now: Date): Promise<Response> {
  const answer = (me: Me, cookies: string[] = []) => {
    const response = Response.json(me, { headers: { "Cache-Control": "no-store" } });
    for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
    return response;
  };
  if (player) return answer(await getMe(data, player, now));
  // An old cookie whose Guest is gone must not stop a new start.
  const clean = new Headers(headers);
  clean.delete("cookie");
  const created = await (await getAuth()).api.signInAnonymous({ headers: clean, returnHeaders: true });
  const profile = await createProfile(data, created.response.user.id, { guest: true, emailVerified: false });
  return answer(await getMe(data, { id: profile._id, profile, email: null }, now), created.headers.getSetCookie());
}
