import { ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActiveAttempts, AttemptResultView, AttemptView, ClueSale, GameMap, Leaderboard, MyAchievements, OpenStep, PointHistory, RunView,
  SearchResult, StageClues, SubmitResult,
} from "../src/shared/api-types.ts";
import { Browser, guest, member, playRound, skipRun, solution, stageId, startServer, wait } from "./api-helper.ts";

let db: Db;
let stop: () => Promise<void>;
beforeAll(async () => ({ db, stop } = await startServer()));
afterAll(() => stop());

const SECRETS = /grading_data|accepted|clue_binding|explanation|solution/;

test("a new player finds the first stage of every world open and the rest locked", async () => {
  const map = await (await guest()).ok<GameMap>("GET", "map");
  expect(map.worlds.map((w) => w.code)).toEqual(["power-bi", "power-apps", "power-automate"]);
  for (const world of map.worlds) {
    expect(world.stages.map((s) => s.state)).toEqual(["open", "locked", "locked", "locked", "locked", "locked"]);
    expect(world.stages[1]).toMatchObject({ lock_reason: "signup_required", ready: true, clues_total: 3 });
  }
  expect((await new Browser().call("GET", "map")).error?.code).toBe("unauthenticated");
});

test("searching the scene: clues, decoys, repeats and obstacles", async () => {
  const browser = await guest();
  const stage = await stageId(browser);
  const reply = await browser.call<RunView>("POST", `stages/${stage}/runs`);
  expect(JSON.stringify(reply.body)).not.toMatch(SECRETS);
  const run = reply.body;
  const objects = run.scene!.objects;
  const results: SearchResult[] = [];
  for (const object of objects) results.push(await browser.ok("POST", `runs/${run.id}/search`, { object_id: object.id }));
  expect(results.filter((r) => r.found)).toHaveLength(3);
  expect(results.filter((r) => r.found).map((r) => r.spawn!.index)).toEqual([0, 1, 2]);
  expect(results.find((r) => !r.found)).toEqual({ found: false, already_owned: false, clue: null, spawn: null });

  const first = objects[results.findIndex((r) => r.found)]!;
  const again = await browser.ok<SearchResult>("POST", `runs/${run.id}/search`, { object_id: first.id });
  expect(again).toMatchObject({ already_owned: true, spawn: { index: 0 } });
  expect((await browser.call("POST", `runs/${run.id}/search`, { object_id: "nope" })).status).toBe(422);
  expect((await browser.ok<StageClues>("GET", `stages/${stage}/clues`)).clues).toHaveLength(3);

  // A new run shows found objects as opened and adds no obstacle for them.
  const second = await browser.ok<RunView>("POST", `stages/${stage}/runs`);
  expect(second.scene!.objects.filter((o) => o.opened)).toHaveLength(3);
  expect(await browser.ok("POST", `runs/${second.id}/search`, { object_id: first.id })).toMatchObject({ already_owned: true, spawn: null });
  expect((await browser.call("POST", `runs/${run.id}/search`, { object_id: first.id })).error?.code).toBe("run_ended");
});

test("searching one object many times at once gives one clue", async () => {
  const { browser, id } = await member(db);
  const run = await browser.ok<RunView>("POST", `stages/${await stageId(browser)}/runs`);
  const scene = await db.collection("scene_version").findOne({ stage_id: new ObjectId(run.stage_id) });
  const object_id = Object.keys(scene!.clue_binding)[0];
  const replies = await Promise.all(Array.from({ length: 6 }, () => browser.call<SearchResult>("POST", `runs/${run.id}/search`, { object_id })));
  expect(replies.map((r) => r.status)).toEqual(Array(6).fill(200));
  expect(replies.filter((r) => !r.body.already_owned)).toHaveLength(1);
  expect(await db.collection("player_clue").countDocuments({ user_id: id })).toBe(1);
});

test("a mission needs a finished run, and never sends the solution early", async () => {
  const browser = await guest();
  const stage = await stageId(browser);
  expect((await browser.call("POST", `stages/${stage}/attempts`)).error?.code).toBe("run_required");
  await skipRun(browser, stage);
  const attempt = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
  expect(attempt).toMatchObject({ total_steps: 10, next_step_no: 1, open_step: null, results: [], round_no: 1 });
  expect(JSON.stringify(attempt)).not.toMatch(SECRETS);

  const base = `attempts/${attempt.id}/steps`;
  expect((await browser.call("POST", `${base}/2/open`)).error?.code).toBe("step_not_ready");
  expect((await browser.call("POST", `${base}/1/submit`, { answer: null })).error?.code).toBe("step_not_ready");
  const opened = await browser.ok<OpenStep>("POST", `${base}/1/open`);
  expect(opened.remaining_ms).toBe(60_000);
  expect(JSON.stringify(opened)).not.toMatch(SECRETS);
  wait(20_000);
  const reopened = await browser.ok<OpenStep>("POST", `${base}/1/open`);
  expect(reopened.remaining_ms).toBe(40_000); // opening again does not restart the clock
  expect(reopened.public_data).toEqual(opened.public_data);

  // A malformed answer is refused and does not count.
  expect((await browser.call("POST", `${base}/1/submit`, { answer: { s1: "zz" } })).status).toBe(422);
  expect((await browser.call("POST", `${base}/1/submit`, { answer: { s1: { $ne: 1 } } })).status).toBe(422);

  await browser.ok("PUT", `${base}/1/draft`, { draft: { s1: "c1" } });
  expect((await browser.call("PUT", `${base}/1/draft`, { draft: { a: { $set: 1 } } })).status).toBe(422);
  expect((await browser.call("PUT", `${base}/1/draft`, { draft: { a: "x".repeat(70_000) } })).status).toBe(422);
  const resumed = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
  expect(resumed).toMatchObject({ id: attempt.id, open_step: { step_no: 1, draft: { s1: "c1" } } });

  // Five identical submissions: one judgement, the same answer to all.
  const answer = await solution(db, attempt.id, 1);
  const replies = await Promise.all(Array.from({ length: 5 }, () => browser.ok<SubmitResult>("POST", `${base}/1/submit`, { answer })));
  for (const reply of replies) expect(reply).toEqual(replies[0]);
  expect(replies[0]).toMatchObject({ result: { is_correct: true, points: 133, solution_canvas: answer }, streak: 1, next_step_no: 2 });
  // A different answer afterwards changes nothing.
  expect((await browser.ok<SubmitResult>("POST", `${base}/1/submit`, { answer: null })).result.is_correct).toBe(true);
  expect((await browser.call("POST", `attempts/${attempt.id}/finish`)).error).toMatchObject({ code: "steps_remaining", details: { steps_left: 9 } });

  // Other players cannot see or touch the round.
  const other = await guest();
  for (const [method, path, body] of [
    ["GET", `attempts/${attempt.id}`], ["POST", `${base}/2/open`], ["POST", `${base}/1/submit`, { answer: null }],
    ["POST", `attempts/${attempt.id}/finish`], ["POST", `attempts/${attempt.id}/clue-purchases`, { slot_no: 1 }],
  ] as const) expect((await other.call(method, path, body)).status, path).toBe(404);
});

test("answers are accepted up to two seconds late, then count as out of time", async () => {
  const browser = await guest();
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  const { id } = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
  await browser.ok("POST", `attempts/${id}/steps/1/open`);
  wait(61_900);
  expect((await browser.ok<SubmitResult>("POST", `attempts/${id}/steps/1/submit`, { answer: await solution(db, id, 1) })).result)
    .toMatchObject({ is_correct: true, points: 100 });
  await browser.ok("POST", `attempts/${id}/steps/2/open`);
  wait(62_100);
  expect((await browser.ok<SubmitResult>("POST", `attempts/${id}/steps/2/submit`, { answer: await solution(db, id, 2) })).result)
    .toMatchObject({ is_correct: false, timed_out: true, points: 0, answer: null });
});

test("a full stage: points, bonuses, unlocking, achievements and history agree", async () => {
  const { browser, id } = await member(db);
  const stage = await stageId(browser);
  const next = await stageId(browser, 2);
  expect((await browser.call("POST", `stages/${next}/runs`)).error?.code).toBe("stage_locked");
  await skipRun(browser, stage);

  const failed = await playRound(db, browser, stage, 5);
  expect(failed).toMatchObject({ passed: false, stars: 0, correct_count: 5, best_streak: 5, bonuses: [], level_after: 1 });
  expect(failed.net_points).toBe(150 + 160 + 170 + 180 + 190);
  expect((await browser.call("POST", `stages/${next}/runs`)).error?.code).toBe("stage_locked");

  const passed = await playRound(db, browser, stage, 10);
  expect(passed.round_no).toBe(2);
  expect(passed).toMatchObject({ passed: true, stars: 3, best_streak: 10, level_before: 1, level_after: 2 });
  expect(passed.bonuses.map((b) => b.source_type)).toEqual(["first_pass", "first_three_stars"]);
  expect(passed.net_points).toBe((150 + 160 + 170 + 180 + 190 + 200 * 5) / 2);
  expect(passed.achievements.map((a) => `${a.name}:${a.tier}`).sort())
    .toEqual(["ดาวเต็มฟ้า:bronze", "นักเดินทาง:bronze", "พึ่งตัวเอง:bronze", "มือแม่น:silver"].sort());
  const missions = await db.collection("attempt").distinct("mission_version_id", { user_id: id });
  expect(missions).toHaveLength(2); // the next round uses another mission

  // Finishing again changes nothing.
  const repeats = await Promise.all([1, 2, 3].map(() => browser.ok<AttemptResultView>("POST", `attempts/${passed.id}/finish`)));
  for (const repeat of repeats) expect(repeat).toEqual(passed);

  const history = await browser.ok<PointHistory>("GET", "me/points");
  expect(history.entries.reduce((sum, e) => sum + e.points, 0)).toBe(passed.total_points);
  expect(history.total_points).toBe(passed.total_points);
  expect(history.entries.every((e) => e.stage_id === stage && e.world === "power-bi")).toBe(true);

  const map = await browser.ok<GameMap>("GET", "map");
  expect(map.worlds[0]!.stages.slice(0, 3).map((s) => s.state)).toEqual(["passed", "open", "locked"]);
  expect(map.worlds[0]!.stages[0]).toMatchObject({ stars: 3, rounds_finished: 2 });
  expect(map.worlds[1]!.stages[1]!.state).toBe("locked");

  const mine = await browser.ok<MyAchievements>("GET", "me/achievements");
  const badges = mine.badges.map((b) => b.id);
  expect(badges.length).toBe(5);
  await browser.ok("PUT", "me/badges/display", { badge_ids: badges.slice(0, 3) });
  await browser.ok("PUT", "me/badges/display", { badge_ids: [badges[2], badges[0]] });
  expect((await browser.ok<{ badges: { id: string }[] }>("GET", "me")).badges.map((b) => b.id)).toEqual([badges[2], badges[0]]);
  expect((await browser.call("PUT", "me/badges/display", { badge_ids: badges.slice(0, 4) })).status).toBe(422);
  expect((await browser.call("PUT", "me/badges/display", { badge_ids: [String(new ObjectId())] })).status).toBe(422);

  const board = await browser.ok<Leaderboard>("GET", "leaderboards?period=all&world=power-bi");
  expect(board.me).toMatchObject({ points: passed.total_points, level: 2 });
  expect(Object.keys(board.rows[0]!).sort()).toEqual(["avatar", "is_me", "level", "nickname", "points", "rank"]);
  expect((await browser.ok<Leaderboard>("GET", "leaderboards?period=all&world=power-apps")).me).toBeNull();
});

test("finishing at the same moment pays once", async () => {
  const { browser, id } = await member(db);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  const { id: attempt } = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
  for (let n = 1; n <= 10; n++) {
    wait(5_000);
    await browser.ok("POST", `attempts/${attempt}/steps/${n}/open`);
    await browser.ok("POST", `attempts/${attempt}/steps/${n}/submit`, { answer: await solution(db, attempt, n) });
  }
  const replies = await Promise.all(Array.from({ length: 5 }, () => browser.ok<AttemptResultView>("POST", `attempts/${attempt}/finish`)));
  for (const reply of replies) expect(reply).toEqual(replies[0]);
  expect(await db.collection("point_ledger").countDocuments({ user_id: id })).toBe(3);
  expect((await db.collection("player_stage").findOne({ user_id: id }))!.rounds_finished).toBe(1);
});

test("bought clues cost this round only, once, and never below zero", async () => {
  const { browser, id } = await member(db);
  const stage = await stageId(browser);
  await skipRun(browser, stage);
  expect((await browser.ok<StageClues>("GET", `stages/${stage}/clues`)).missing).toEqual([1, 2, 3].map((slot_no) => ({ slot_no, price: 100 })));
  const attempt = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
  const buy = (slot_no: number) => browser.call<ClueSale>("POST", `attempts/${attempt.id}/clue-purchases`, { slot_no });
  const replies = await Promise.all([buy(1), buy(1), buy(1), buy(1)]);
  for (const reply of replies) expect(reply.body).toMatchObject({ price: 100, clue_cost: 100, clue: { source: "bought" } });
  expect((await buy(2)).body.clue_cost).toBe(200);
  const poor = await playRound(db, browser, stage, 1);
  expect(poor).toMatchObject({ gross_points: 150, clue_cost: 200, net_points: 0 });
  expect(await db.collection("point_ledger").countDocuments({ user_id: id })).toBe(0);

  // Owned for good: the next round is free of charge, and passing does not count as "without buying".
  const second = await playRound(db, browser, stage, 6);
  expect(second).toMatchObject({ passed: true, clue_cost: 0 });
  expect(second.achievements.map((a) => a.name)).not.toContain("พึ่งตัวเอง");
});

test("a round left for 30 minutes is closed, by the player's return or by the job", async () => {
  const { browser } = await member(db);
  const [a, b] = [await stageId(browser), await stageId(browser, 1, "power-apps")];
  const start = async (stage: string) => {
    await skipRun(browser, stage);
    const { id } = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
    await browser.ok("POST", `attempts/${id}/steps/1/open`);
    await browser.ok("POST", `attempts/${id}/steps/1/submit`, { answer: await solution(db, id, 1) });
    return id;
  };
  const first = await start(a);
  wait(29 * 60_000);
  expect((await browser.ok<ActiveAttempts>("GET", "attempts/active")).attempts.map((r) => r.id)).toEqual([first]);
  wait(2 * 60_000);
  expect((await browser.call("POST", `attempts/${first}/steps/2/open`)).error?.code).toBe("attempt_finished");
  const closed = await browser.ok<AttemptResultView>("GET", `attempts/${first}`);
  expect(closed).toMatchObject({ status: "finished", expired: true, correct_count: 1, net_points: 150 });
  expect(closed.results).toHaveLength(1); // solutions of steps never opened stay hidden

  const second = await start(b);
  wait(31 * 60_000);
  const cron = await browser.call<{ done: number; failed: number }>("GET", "jobs/expire-attempts", undefined, { authorization: "Bearer cron" });
  expect(cron.body.failed).toBe(0);
  expect(cron.body.done).toBeGreaterThan(0);
  expect(await browser.ok("GET", `attempts/${second}`)).toMatchObject({ status: "finished", expired: true });
  expect((await browser.call("GET", "jobs/check-points", undefined, { authorization: "Bearer cron" })).body).toEqual({ mismatches: 0 });
  expect((await browser.call("GET", "jobs/check-points")).status).toBe(401);
  expect((await browser.call("GET", "jobs/constructor", undefined, { authorization: "Bearer cron" })).status).toBe(404);
});

test("a boss fight has cutscenes that match the result", async () => {
  const { browser, id } = await member(db);
  const [fifth, boss] = [await stageId(browser, 5, "power-automate"), await stageId(browser, 6, "power-automate")];
  const now = new Date();
  await db.collection("player_stage").insertOne({
    user_id: id, stage_id: new ObjectId(fifth), run_completed: true, passed_at: now, best_stars: 1, rounds_finished: 1,
    created_at: now, updated_at: now, deleted_at: null, deleted_by: null,
  });
  await skipRun(browser, boss);
  const attempt = await browser.ok<AttemptView>("POST", `stages/${boss}/attempts`);
  expect(attempt).toMatchObject({ total_steps: 15, cutscene: { moment: "intro" } });
  const scenes: unknown[] = [];
  for (let n = 1; n <= 15; n++) {
    wait(5_000);
    await browser.ok("POST", `attempts/${attempt.id}/steps/${n}/open`);
    const answer = n > 4 && n < 9 ? null : await solution(db, attempt.id, n);
    const reply = await browser.ok<SubmitResult>("POST", `attempts/${attempt.id}/steps/${n}/submit`, { answer });
    if (reply.cutscene) scenes.push([n, reply.cutscene.condition]);
  }
  expect(scenes).toEqual([[5, "advantage"], [10, "disadvantage"]]);
  const result = await browser.ok<AttemptResultView>("POST", `attempts/${attempt.id}/finish`);
  expect(result).toMatchObject({ passed: true, correct_count: 11, stars: 0, cutscene: { condition: "passed" }, bonuses: [{ source_type: "first_boss_win", points: 500 }] });
});

test("calls that come too fast are refused", async () => {
  const browser = await guest();
  const run = await browser.ok<RunView>("POST", `stages/${await stageId(browser)}/runs`);
  const statuses: number[] = [];
  for (let i = 0; i < 21; i++) statuses.push((await browser.call("POST", `runs/${run.id}/search`, { object_id: "obj1" })).status);
  // A window may turn over in between only if the clock moves, and here it stands almost still.
  expect(statuses.at(-1)).toBe(429);
  wait(60_000);
  expect((await browser.call("POST", `runs/${run.id}/search`, { object_id: "obj1" })).status).toBe(200);
});
