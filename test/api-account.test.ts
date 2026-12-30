import { ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { clearLeaderboardCache } from "../src/server/ranking/leaderboard.ts";
import type { Leaderboard, Me } from "../src/shared/api-types.ts";
import { Browser, credentials, guest, member, playRound, skipRun, stageId, startServer, wait } from "./api-helper.ts";

let db: Db;
let stop: () => Promise<void>;
beforeAll(async () => ({ db, stop } = await startServer()));
afterAll(() => stop());

const cron = { authorization: "Bearer cron" };
const DAY = 86_400_000;
const OWNED = ["player_clue", "point_ledger", "leaderboard_score", "user_achievement", "user_badge", "attempt", "stage_run", "player_stage", "user_stats", "consent"];
const rowsOf = async (user_id: ObjectId) =>
  (await Promise.all(OWNED.map((name) => db.collection(name).countDocuments({ user_id })))).reduce((a, b) => a + b, 0);

test("starting twice keeps one Guest", async () => {
  const browser = await guest();
  const me = await browser.ok<Me>("GET", "me");
  expect(me).toMatchObject({ is_guest: true, email: null, total_points: 0, level: 1, next: { points_needed: 1000 } });
  expect((await browser.ok<Me>("POST", "guest")).id).toBe(me.id);
  expect((await browser.call("POST", "auth/sign-in/anonymous", {})).status).toBe(404);
});

test("a Guest who signs up keeps the player id and points, once", async () => {
  const browser = await guest();
  const before = await browser.ok<Me>("GET", "me");
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  const round = await playRound(db, browser, stage, 7);
  const { me, id, login } = await member(db, browser);
  expect(me).toMatchObject({ id: before.id, is_guest: false, guest_expires_at: null, email: login.email, total_points: round.total_points });
  expect(await db.collection("user").countDocuments({ isAnonymous: true, _id: new ObjectId(String((await db.collection("user_profile").findOne({ _id: id }))!.auth_user_id)) })).toBe(0);
  // Real names are not stored.
  expect((await db.collection("user").findOne({ email: login.email }))!.name).toBe("player");

  // The clean-up job must leave them alone, and stage 2 is open now.
  wait(25 * 3_600_000);
  await browser.call("GET", "jobs/delete-guests", undefined, cron);
  expect(await db.collection("user_profile").countDocuments({ _id: id })).toBe(1);

  // Signing in to an existing account from another Guest session does not move that Guest's points.
  const other = await guest();
  const otherId = (await other.ok<Me>("GET", "me")).id;
  await skipRun(other, stage);
  await playRound(db, other, stage, 3);
  await other.ok("POST", "auth/sign-in/email", login);
  const signedIn = await other.ok<Me>("GET", "me");
  expect(signedIn).toMatchObject({ id: me.id, total_points: round.total_points });
  expect(await db.collection("user_profile").countDocuments({ _id: new ObjectId(otherId), is_guest: true })).toBe(1);
});

test("a member must accept the terms before playing", async () => {
  const browser = new Browser();
  await browser.ok("POST", "auth/sign-up/email", { ...credentials(), name: "x" });
  const stage = await stageId(browser);
  expect((await browser.call("POST", `stages/${stage}/runs`)).error).toMatchObject({ code: "consent_required" });
  expect((await browser.call("POST", "me/consents", { terms_version: "old" })).status).toBe(409);
  const { consent } = await browser.ok<Me>("GET", "me");
  expect(await browser.ok<Me>("POST", "me/consents", { terms_version: consent.required_version })).toMatchObject({ consent: { accepted: true } });
  await browser.ok("POST", `stages/${stage}/runs`);
});

test("nickname, avatar and settings", async () => {
  const [a, b] = [await member(db), await member(db)];
  const me = await a.browser.ok<Me>("PATCH", "me", { nickname: "นายน์ 99", avatar: "fox", settings: { volume: 20 } });
  expect(me).toMatchObject({ nickname: "นายน์ 99", avatar: "fox", settings: { volume: 20, sound: true } });
  expect((await b.browser.call("PATCH", "me", { nickname: "นายน์  99" })).error?.code).toBe("nickname_taken");
  for (const body of [{ nickname: "ab" }, { nickname: "<script>" }, { role: "admin" }, { settings: { volume: 200 } }, {}, { avatar: "../x" }, "not json"]) {
    expect((await a.browser.call("PATCH", "me", body)).status, JSON.stringify(body)).toBe(422);
  }
});

test("suspension applies at once and hides the player from the ranking", async () => {
  const { browser, id } = await member(db);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  await playRound(db, browser, stage, 10);
  const ranked = async () => {
    clearLeaderboardCache();
    return (await browser.ok<Leaderboard>("GET", "leaderboards?period=week")).rows.some((row) => row.is_me);
  };
  expect(await ranked()).toBe(true);
  await db.collection("user_profile").updateOne({ _id: id }, { $set: { status: "suspended" } });
  expect((await browser.call("POST", `stages/${stage}/runs`)).error?.code).toBe("suspended");
  expect((await browser.ok<Me>("GET", "me")).status).toBe("suspended");
  expect(await ranked()).toBe(false);
  await db.collection("user_profile").updateOne({ _id: id }, { $set: { status: "active" } });
  await db.collection("user").updateOne({ _id: new ObjectId(String((await db.collection("user_profile").findOne({ _id: id }))!.auth_user_id)) }, { $set: { emailVerified: false } });
  await browser.ok("GET", "me");
  expect(await ranked()).toBe(false); // the email is no longer verified
});

test("ranking order: points, then who got there first; Guests are never shown", async () => {
  clearLeaderboardCache();
  const stage = await stageId(await guest(), 1, "power-apps");
  const visitor = await guest();
  await skipRun(visitor, stage);
  await playRound(db, visitor, stage, 10);
  const players = [];
  for (const right of [6, 9, 6]) {
    const player = await member(db);
    await skipRun(player.browser, stage);
    await playRound(db, player.browser, stage, right);
    players.push(player);
  }
  clearLeaderboardCache();
  const board = await new Browser().ok<Leaderboard>("GET", "leaderboards?period=month&world=power-apps");
  expect(board.rows.map((row) => row.nickname)).toEqual([players[1]!, players[0]!, players[2]!].map((p) => p.me.nickname));
  expect(board.rows.map((row) => row.rank)).toEqual([1, 2, 3]);
  expect(board.me).toBeNull();
  expect((await players[2]!.browser.ok<Leaderboard>("GET", "leaderboards?period=month&world=power-apps")).me).toMatchObject({ rank: 3, is_me: true });
  expect((await visitor.ok<Leaderboard>("GET", "leaderboards?period=month&world=power-apps")).me).toBeNull();
  expect((await visitor.call("GET", "leaderboards?period=year")).status).toBe(422);
});

test("a Guest can delete everything at once", async () => {
  const browser = await guest();
  const id = new ObjectId((await browser.ok<Me>("GET", "me")).id);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  await playRound(db, browser, stage, 10);
  expect(await rowsOf(id)).toBeGreaterThan(5);
  expect(await browser.ok("DELETE", "me")).toMatchObject({ deleted: "permanently" });
  expect(await rowsOf(id)).toBe(0);
  expect(await db.collection("user_profile").countDocuments({ _id: id })).toBe(0);
  expect((await browser.call("GET", "me")).status).toBe(401);
  expect((await browser.ok<Me>("POST", "guest")).id).not.toBe(String(id));
});

test("Guests who never sign up are removed after 24 hours", async () => {
  const browser = await guest();
  const id = new ObjectId((await browser.ok<Me>("GET", "me")).id);
  const other = await member(db);
  wait(23 * 3_600_000);
  await browser.call("GET", "jobs/delete-guests", undefined, cron);
  expect(await db.collection("user_profile").countDocuments({ _id: id })).toBe(1);
  wait(2 * 3_600_000);
  expect((await browser.call<{ failed: number }>("GET", "jobs/delete-guests", undefined, cron)).body.failed).toBe(0);
  expect(await db.collection("user_profile").countDocuments({ is_guest: true })).toBe(0);
  expect(await db.collection("user").countDocuments({ isAnonymous: true })).toBe(0);
  expect(await db.collection("user_profile").countDocuments({ _id: other.id })).toBe(1);
});

test("a deleted member is hidden now and erased after 28 days, but results stay", async () => {
  const { browser, id, login } = await member(db);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  await playRound(db, browser, stage, 10);
  const file = await browser.ok<{ profile: { email: string }; attempt: unknown[]; point_ledger: unknown[] }>("POST", "me/export");
  expect(file).toMatchObject({ profile: { email: login.email } });
  expect(file.attempt).toHaveLength(1);
  expect(JSON.stringify(file)).not.toMatch(/grading_data|auth_user_id/);

  const kept = await rowsOf(id);
  expect(await browser.ok("DELETE", "me")).toMatchObject({ deleted: "scheduled" });
  expect((await browser.call("GET", "me")).status).toBe(401);
  await browser.ok("POST", "auth/sign-in/email", login);
  expect((await browser.call("GET", "me")).error?.code).toBe("account_deleted");

  const erase = () => browser.call("GET", "jobs/erase-accounts", undefined, cron);
  wait(27 * DAY);
  expect((await erase()).body).toMatchObject({ done: 0 });
  wait(2 * DAY);
  expect((await erase()).body).toMatchObject({ done: 1, failed: 0 });
  expect((await erase()).body).toMatchObject({ done: 0 });
  expect(await db.collection("user").countDocuments({ email: login.email })).toBe(0);
  expect(await db.collection("user_profile").findOne({ _id: id })).toMatchObject({ nickname: `deleted-${id}`, avatar: null, settings: {} });
  expect(await rowsOf(id)).toBe(kept);
  expect((await new Browser().call("POST", "auth/sign-in/email", login)).status).toBe(401);
});

test("requests from another site are refused", async () => {
  const browser = await guest();
  expect((await browser.call("PATCH", "me", { avatar: "fox" }, { origin: "https://evil.test" })).error?.code).toBe("bad_origin");
  expect((await browser.call("PATCH", "me", { avatar: "fox" }, { origin: "null" })).error?.code).toBe("bad_origin");
});

test("Guest starts are limited per address and unexpected errors stay vague", async () => {
  const headers = { "x-real-ip": "203.0.113.9" };
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) statuses.push((await new Browser().call("POST", "guest", undefined, headers)).status);
  expect(statuses.filter((s) => s === 200)).toHaveLength(30);
  expect(statuses.at(-1)).toBe(429);

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { errorResponse } = await import("../src/server/http/route.ts"); // after next/server is replaced
  const reply = errorResponse(new Error("connect mongodb+srv://user:secret@host failed"), new Request("http://localhost/api/v1/me"));
  expect(reply.status).toBe(500);
  expect(JSON.stringify([await reply.json(), log.mock.calls])).not.toContain("secret");
  log.mockRestore();
});

test("one email makes one account, also when signing up twice at once", async () => {
  const login = credentials();
  const signUp = () => new Browser().call("POST", "auth/sign-up/email", { ...login, name: "x" });
  await Promise.all([signUp(), signUp(), signUp()]);
  expect(await db.collection("user").countDocuments({ email: login.email })).toBe(1);
});

test("an active player stays signed in past 7 days, and signing in again after expiry works at once", async () => {
  const { browser, me, login } = await member(db);
  for (let i = 0; i < 4; i++) {
    wait(3 * DAY);
    const reply = await browser.call<Me>("GET", "me");
    expect(reply.status).toBe(200);
    expect(reply.response.headers.getSetCookie().join()).toContain("session_token");
  }
  wait(8 * DAY);
  expect((await browser.call("GET", "me")).status).toBe(401);
  browser.cookies.set("better-auth.session_token", browser.cookies.get("better-auth.session_token") ?? "stale.value");
  await browser.ok("POST", "auth/sign-in/email", login);
  expect((await browser.ok<Me>("GET", "me")).id).toBe(me.id);
});
