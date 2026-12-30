import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Me, PublicConfig } from "../src/shared/api-types.ts";
import { Browser, credentials, guest, startServer } from "./api-helper.ts";

let db: Db;
let stop: () => Promise<void>;
beforeAll(async () => {
  vi.stubEnv("FACEBOOK_CLIENT_ID", "app-1");
  vi.stubEnv("FACEBOOK_CLIENT_SECRET", "app-secret");
  ({ db, stop } = await startServer());
});
afterAll(() => stop?.());
afterEach(() => vi.unstubAllGlobals());

/** Answers as Facebook would, so no request leaves this machine. */
function facebookReturns(profile: { id: string; email?: string }, appId = "app-1") {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "graph.facebook.com") throw new Error(`unexpected request: ${url.hostname}`);
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: "token", token_type: "bearer", expires_in: 3600 });
    if (url.pathname === "/debug_token") return Response.json({ data: { is_valid: true, app_id: appId, user_id: profile.id } });
    return Response.json({ name: "ชื่อจริง", picture: { data: { url: "https://example.test/photo.jpg" } }, ...profile });
  });
}
async function signIn(browser: Browser): Promise<URL> {
  const { url } = await browser.ok<{ url: string }>("POST", "auth/sign-in/social", { provider: "facebook", callbackURL: "/done", errorCallbackURL: "/failed" });
  const facebook = new URL(url);
  expect(facebook.hostname).toBe("www.facebook.com");
  expect(facebook.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/v1/auth/callback/facebook");
  const reply = await browser.call("GET", `auth/callback/facebook?code=code&state=${facebook.searchParams.get("state")}`);
  expect(reply.status).toBe(302);
  return new URL(reply.response.headers.get("location")!, "http://localhost:3000");
}

test("config offers Facebook and no longer Microsoft", async () => {
  const config = await new Browser().ok<PublicConfig>("GET", "config");
  expect(config.sign_in).toEqual({ email: true, google: false, facebook: true });
  const reply = await new Browser().call("POST", "auth/sign-in/social", { provider: "microsoft", callbackURL: "/" });
  expect(reply.status).toBe(404);
});

test("a Guest who signs in with Facebook keeps the player id; the email still needs confirming", async () => {
  const browser = await guest();
  const before = await browser.ok<Me>("GET", "me");
  const { email } = credentials();
  facebookReturns({ id: "fb-1", email });
  expect((await signIn(browser)).pathname).toBe("/done");
  const me = await browser.ok<Me>("GET", "me");
  expect(me).toMatchObject({ id: before.id, is_guest: false, email, email_verified: false });
  expect(await db.collection("user").findOne({ email })).toMatchObject({ name: "player", image: null });

  // Signing in again on another device opens the same player.
  const other = new Browser();
  await signIn(other);
  expect((await other.ok<Me>("GET", "me")).id).toBe(before.id);
});

test("Facebook accounts without an email are sent back with a reason", async () => {
  facebookReturns({ id: "fb-2" });
  const browser = new Browser();
  const back = await signIn(browser);
  expect([back.pathname, back.searchParams.get("error")]).toEqual(["/failed", "email_not_found"]);
  expect((await browser.call("GET", "me")).status).toBe(401);
});

test("a matching email does not open an existing account", async () => {
  const login = credentials();
  await new Browser().ok("POST", "auth/sign-up/email", { ...login, name: "x" });
  await db.collection("user").updateOne({ email: login.email }, { $set: { emailVerified: true } });
  facebookReturns({ id: "fb-3", email: login.email });
  const browser = new Browser();
  const back = await signIn(browser);
  expect([back.pathname, back.searchParams.get("error")]).toEqual(["/failed", "account_not_linked"]);
  expect((await browser.call("GET", "me")).status).toBe(401);
});

test("a token issued to another Facebook app is refused", async () => {
  facebookReturns({ id: "fb-4", email: credentials().email }, "someone-else");
  const back = await signIn(new Browser());
  expect(back.pathname).toBe("/failed");
});
