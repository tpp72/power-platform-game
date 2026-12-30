import { randomUUID } from "node:crypto";
import { ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, expect, test } from "vitest";
import { grantRole } from "../src/server/admin/grant.ts";
import { Data } from "../src/server/data/table.ts";
import { Browser, member, playRound, skipRun, staff, stageId, startServer, wait } from "./api-helper.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: Db;
let stop: () => Promise<void>;
let admin: Awaited<ReturnType<typeof staff>>;
beforeAll(async () => {
  ({ db, stop } = await startServer());
  admin = await staff(db, "admin");
});
afterAll(() => stop());
const reason = "ทดสอบระบบ";
const code = async (browser: Browser, method: string, path: string, body?: unknown) => (await browser.call(method, path, body)).error?.code;

test("points are adjusted once, counted in the right period and never below zero", async () => {
  const { browser, id } = await member(db);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  const { total_points: start } = await playRound(db, browser, stage, 10);
  const [entry] = await db.collection("point_ledger").find({ user_id: id, source_type: "attempt_net" }).toArray();
  wait(40 * 86_400_000);
  admin = await staff(db, "admin"); // sessions last 7 days
  const adjust = (body: object) => admin.browser.call<any>("POST", "admin/point-adjustments", { request_id: randomUUID(), user_id: id, reason, ...body });

  const body = { request_id: randomUUID(), points: -100, entry_id: entry!._id };
  const both = await Promise.all([adjust(body), adjust(body)]);
  expect(both.map((reply) => reply.status)).toEqual([200, 200]);
  expect(both[0].body.total_points).toBe(start - 100);
  expect(both[1].body.entry.id).toBe(both[0].body.entry.id);
  expect((await adjust({ ...body, points: 5 })).error?.code).toBe("duplicate");
  expect(new Date(both[0].body.entry.effective_at)).toEqual(entry!.effective_at);
  const rows = await db.collection("leaderboard_score").find({ user_id: id }).toArray();
  expect(rows).toHaveLength(6); // week, month and all: overall and for the world, all of the original date
  expect(rows.filter((row) => row.world_id === null).map((row) => row.points)).toEqual([start - 100, start - 100, start - 100]);

  expect((await adjust({ points: -start })).error?.code).toBe("invalid_input");
  expect((await adjust({ points: 5000 })).body).toMatchObject({ total_points: start + 4900 });
  expect((await adjust({ points: 0 })).error?.code).toBe("invalid_input");
  expect((await admin.browser.call<any>("GET", "admin/audit-logs?action=points.adjust")).body.items).toHaveLength(2);
  const job = await new Browser().call("GET", "jobs/check-points", undefined, { authorization: "Bearer cron" });
  expect(job.body).toEqual({ mismatches: 0 });
});

test("players are found, suspended and brought back", async () => {
  const { browser, id, login, me } = await member(db);
  const find = async (q: string) => (await admin.browser.ok<any>("GET", `admin/players?q=${encodeURIComponent(q)}`)).items.map((p: any) => p.id);
  expect(await find(login.email)).toEqual([me.id]);
  expect(await find(me.nickname.slice(0, 12))).toEqual([me.id]);
  expect(await find("@example.test")).toEqual([]);
  expect(await find(".*")).toEqual([]);
  expect(await admin.browser.ok("GET", `admin/players/${me.id}`)).toMatchObject({ email: login.email, answer_speed: { suspicious: false } });

  expect(await code(admin.browser, "PATCH", `admin/players/${me.id}`, { status: "suspended" })).toBe("invalid_input");
  await admin.browser.ok("PATCH", `admin/players/${me.id}`, { status: "suspended", reason });
  expect(await code(browser, "PATCH", "me", { avatar: null })).toBe("suspended");
  await admin.browser.ok("PATCH", `admin/players/${me.id}`, { status: "active", reason });
  await browser.ok("PATCH", "me", { avatar: null });
  expect(await code(admin.browser, "PATCH", `admin/players/${admin.id}`, { status: "suspended", reason })).toBe("own_work");
  expect((await admin.browser.ok<any>("GET", `admin/audit-logs?target_id=${id}`)).items.map((row: any) => [row.old_value, row.new_value])).toEqual([
    [{ status: "suspended" }, { status: "active" }], [{ status: "active" }, { status: "suspended" }],
  ]);
});

test("roles change with a reason, never one's own, and two Admins cannot remove each other", async () => {
  const { browser, id, me, login } = await member(db);
  const role = (by: typeof admin, who: ObjectId, to: string) => by.browser.call("PATCH", `admin/roles/${who}`, { role: to, reason });
  expect((await role(admin, admin.id, "player")).error?.code).toBe("own_work");
  expect((await role(admin, id, "editor")).status).toBe(200);
  expect(await code(browser, "GET", "admin/missions")).toBe("two_factor_required");
  expect((await admin.browser.ok<any>("GET", "admin/roles")).items.map((p: any) => p.id)).toContain(me.id);
  expect((await role(admin, id, "player")).status).toBe(200);
  expect(await code(browser, "GET", "admin/missions")).toBe("forbidden");
  await db.collection("user").updateOne({ email: login.email }, { $set: { emailVerified: false } });
  await browser.ok("GET", "me");
  expect((await role(admin, id, "editor")).error?.code).toBe("invalid_input");

  const second = await staff(db, "admin");
  await db.collection("user_profile").updateMany({ role: "admin", _id: { $nin: [admin.id, second.id] } }, { $set: { role: "player" } });
  wait(1000); // the clock of the tests stands still, and writing the same updated_at again is no write at all
  const replies = await Promise.all([role(admin, second.id, "player"), role(second, admin.id, "player")]);
  expect(replies.filter((reply) => reply.status === 200)).toHaveLength(1);
  expect(await db.collection("user_profile").countDocuments({ role: "admin" })).toBe(1);
  if (replies[1]!.status === 200) admin = second;

  const fresh = await member(db);
  await grantRole(new Data(db), fresh.login.email.toUpperCase(), "editor", new Date());
  expect((await db.collection("user_profile").findOne({ _id: fresh.id }))!.role).toBe("editor");
  await expect(grantRole(new Data(db), login.email, "admin", new Date())).rejects.toThrow("ยืนยันอีเมล");
});

test("new rules apply to rounds started after them", async () => {
  const { items, current_id } = await admin.browser.ok<any>("GET", "admin/rules");
  const { points, bonuses, clue_prices, pass_rules, star_rules, levels } = items.find((row: any) => row.id === current_id);
  const rules = { reason, points, bonuses, clue_prices, pass_rules, star_rules, levels };
  expect(await code(admin.browser, "POST", "admin/rules", { ...rules, levels: [...levels].reverse() })).toBe("invalid_input");
  expect(await code(admin.browser, "POST", "admin/rules", { ...rules, active_from: "2020-01-01T00:00:00Z" })).toBe("invalid_input");
  const { browser } = await member(db);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  const attempt = await browser.ok<any>("POST", `stages/${stage}/attempts`);
  const added = await admin.browser.ok<any>("POST", "admin/rules", { ...rules, clue_prices: { ...clue_prices, 1: 77 } });
  expect(added.version_no).toBe(items[0].version_no + 1);
  wait(1000);
  expect((await browser.ok<any>("GET", `stages/${stage}/clues`)).missing[0].price).toBe(clue_prices["1"]);
  expect((await (await member(db)).browser.ok<any>("GET", `stages/${stage}/clues`)).missing[0].price).toBe(77);
  expect(attempt.id).toBeDefined();
});

test("reports count rounds, steps and signs of cheating", async () => {
  const editor = await staff(db, "editor");
  const { browser, me } = await member(db);
  const stage = await stageId(browser, 1, "power-apps");
  await skipRun(browser, stage);
  await playRound(db, browser, stage, 10); // answers at once
  await browser.ok("POST", `stages/${stage}/attempts`);
  wait(31 * 60_000);
  await new Browser().call("GET", "jobs/expire-attempts", undefined, { authorization: "Bearer cron" });
  const get = (path: string) => editor.browser.ok<any>("GET", `admin/reports/${path}?stage_id=${stage}`);
  expect(await get("overview")).toMatchObject({ active_players: 1, rounds_started: 2, rounds_completed: 1, completion_rate: 0.5 });
  expect((await get("stages")).items).toMatchObject([{ rounds_started: 2, pass_rate: 1, runs: { skipped: 1 }, quit_at: [{ step_no: 0, count: 1 }] }]);
  const questions = await get("questions");
  expect(questions.items).toHaveLength(10);
  expect(questions.items[0]).toMatchObject({ players: 1, correct_rate: 1, flag: null });
  expect(await code(editor.browser, "GET", "admin/reports/anomalies")).toBe("forbidden");
  expect((await admin.browser.ok<any>("GET", "admin/reports/anomalies")).fast_answers.map((p: any) => p.user_id)).toContain(me.id);
  expect((await admin.browser.ok<any>("GET", `admin/players/${me.id}`)).answer_speed).toMatchObject({ fast_answers: 10, suspicious: true });
  expect(await code(editor.browser, "GET", "admin/reports/overview?from=2026-01-01")).toBe("invalid_input");

  // A step nearly everybody gets wrong, answered by 50 people.
  const [attempt] = await db.collection("attempt").find({ stage_id: new ObjectId(stage), "result.expired": false }).toArray();
  const { _id, ...copy } = attempt!;
  const steps = copy.steps.map((step: any) => ({ ...step, is_correct: false, answer: { s1: "c1" }, points: 0 }));
  await db.collection("attempt").insertMany(Array.from({ length: 50 }, () => ({ ...copy, _id: new ObjectId(), user_id: new ObjectId(), steps })));
  const [worst] = (await get("questions")).items;
  expect(worst).toMatchObject({ players: 51, flag: "too_hard", common_wrong: [{ count: 50 }] });
  expect(_id).toBeDefined();
});
