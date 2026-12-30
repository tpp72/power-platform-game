import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { PublicConfig } from "../src/shared/api-types.ts";
import { emailContent } from "../src/server/auth/email.ts";
import worker, { dueJobs } from "../scheduler/worker.js";
import { Browser, credentials, startServer } from "./api-helper.ts";
import vercel from "../vercel.json";
import { JOBS } from "../src/server/jobs/jobs.ts";

interface Sent { from: string; to: string[]; subject: string; html: string; text: string }
let db: Db;
let stop: () => Promise<void>;
let sent: { headers: Headers; body: Sent }[];
let replies: (() => Response)[];
beforeAll(async () => { ({ db, stop } = await startServer()); });
afterAll(() => stop?.());
beforeEach(() => {
  sent = [];
  replies = [];
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Game <no-reply@example.test>");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toBe("https://api.resend.com/emails");
    sent.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return replies.shift()?.() ?? Response.json({ id: "1" });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("EMAIL_FROM", "");
});
const emails = (count: number) => vi.waitFor(() => expect(sent).toHaveLength(count), 5_000);
const linkIn = (text: string) => new URL(/https?:\S+/.exec(text)![0]);
const open = (browser: Browser, link: URL) => browser.call("GET", link.href.split("/api/v1/")[1]!);

test("signing up sends a link that confirms the email", async () => {
  const browser = new Browser();
  expect((await browser.ok<PublicConfig>("GET", "config")).email_delivery).toBe(true);
  const login = credentials();
  await browser.ok("POST", "auth/sign-up/email", { ...login, name: "x", callbackURL: "/done" });
  await emails(1);
  expect(sent[0]!.headers.get("authorization")).toBe("Bearer re_test");
  expect(sent[0]!.body).toMatchObject({ from: "Game <no-reply@example.test>", to: [login.email] });
  expect((await open(browser, linkIn(sent[0]!.body.text))).status).toBe(302);
  expect((await db.collection("user").findOne({ email: login.email }))!.emailVerified).toBe(true);
});

test("a forgotten password can be replaced through the emailed link; unknown addresses look the same", async () => {
  const login = credentials();
  await new Browser().ok("POST", "auth/sign-up/email", { ...login, name: "x" });
  await emails(1);
  const browser = new Browser();
  const known = await browser.ok("POST", "auth/request-password-reset", { email: login.email, redirectTo: "/reset" });
  await emails(2);
  expect(await browser.ok("POST", "auth/request-password-reset", { email: "nobody@example.test", redirectTo: "/reset" })).toEqual(known);
  const back = await open(browser, linkIn(sent[1]!.body.text));
  const token = new URL(back.response.headers.get("location")!, "http://localhost:3000").searchParams.get("token");
  await browser.ok("POST", "auth/reset-password", { token, newPassword: "another horse 10" });
  await browser.ok("POST", "auth/sign-in/email", { ...login, password: "another horse 10" });
  expect(sent).toHaveLength(2);
});

test("a server error is tried once more with the same key; a refusal is not, and the log has no address", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  replies = [() => new Response("", { status: 503 })];
  await new Browser().ok("POST", "auth/sign-up/email", { ...credentials(), name: "x" });
  await emails(2);
  expect(sent[0]!.headers.get("idempotency-key")).toBe(sent[1]!.headers.get("idempotency-key"));

  const login = credentials();
  replies = [() => Response.json({ name: "daily_quota_exceeded", message: `no more to ${login.email}` }, { status: 429 })];
  await new Browser().ok("POST", "auth/sign-up/email", { ...login, name: "x" }); // the account is still made
  await vi.waitFor(() => expect(log).toHaveBeenCalled());
  const lines = log.mock.calls.flat().map((part) => (part instanceof Error ? part.stack : String(part))).join("\n");
  expect(lines).toContain("daily_quota_exceeded");
  expect(lines).not.toContain(login.email);
  expect(sent).toHaveLength(3);
  log.mockRestore();
});

test("links are escaped in the page", () => {
  expect(emailContent({ kind: "reset", link: 'https://x.test/?a=1&b="><script>' }).html).not.toContain('"><script>');
});

test("Vercel calls every job once a day", () => {
  expect(vercel.crons.map(({ path }) => path.split("/").at(-1)).sort()).toEqual(Object.keys(JOBS).sort());
  for (const { schedule } of vercel.crons) expect(schedule).toMatch(/^\d+ \d+ \* \* \*$/);
});

test("the Worker calls the frequent jobs and reports failures", async () => {
  expect(dueJobs(Date.UTC(2026, 0, 1, 3, 0))).toEqual(["expire-attempts", "delete-guests", "count-achievements"]);
  expect(dueJobs(Date.UTC(2026, 0, 1, 3, 55))).toEqual(["expire-attempts"]);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const run = (secret: string) => {
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string> }) =>
      (await new Browser().call("GET", url.split("/api/v1/")[1]!, undefined, { authorization: init.headers.Authorization! })).response);
    return worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 1) }, { CRON_SECRET: secret, GAME_URL: "https://game.test" });
  };
  await expect(run("wrong")).rejects.toThrow("expire-attempts 401");
  await expect(run("cron")).resolves.toBeUndefined();
});
