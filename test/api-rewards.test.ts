import { ObjectId, type Db, type Document } from "mongodb";
import { afterAll, beforeAll, expect, test } from "vitest";
import { encryptCode } from "../src/server/rewards/codes.ts";
import type { CurrentCampaigns, RewardView } from "../src/shared/api-types.ts";
import { Browser, guest, member, startServer, wait } from "./api-helper.ts";

let db: Db;
let stop: () => Promise<void>;
beforeAll(async () => ({ db, stop } = await startServer()));
afterAll(() => stop());

const HOUR = 3_600_000;
const add = async (name: string, fields: Document) => {
  const now = new Date();
  const row = { _id: new ObjectId(), ...fields, created_at: now, updated_at: now, ...(name === "point_ledger" ? {} : { deleted_at: null, deleted_by: null }) };
  await db.collection(name).insertOne(row);
  return row._id;
};
const campaign = (extra: Document = {}) => {
  const now = Date.now();
  return add("campaign", {
    name: "เปิดตัว", starts_at: new Date(now - HOUR), ends_at: new Date(now + HOUR), claim_until: new Date(now + 7 * 24 * HOUR),
    count_existing: false, status: "published", ...extra,
  });
};
const tier = (campaign_id: ObjectId, extra: Document = {}) =>
  add("reward_tier", { campaign_id, required_level: 2, required_points: 1000, reward_type: "physical", badge_id: null, quota: 5, claimed_count: 0, ...extra });
const points = (user_id: ObjectId, amount: number, at = Date.now()) =>
  add("point_ledger", { user_id, world_id: null, points: amount, source_type: "admin_adjustment", source_key: String(new ObjectId()), effective_at: new Date(at) });
const claim = (browser: Browser, id: ObjectId) => browser.call<RewardView>("POST", `rewards/${id}/claim`);

test("free play shows nothing about rewards", async () => {
  expect(await new Browser().ok("GET", "campaigns/current")).toEqual({ campaign: null, claiming: [] });
  await campaign({ status: "draft" });
  expect(await new Browser().ok("GET", "campaigns/current")).toEqual({ campaign: null, claiming: [] });
});

test("only players who reach the level during the campaign may claim", async () => {
  const running = await campaign();
  const reward = await tier(running);
  expect((await claim(await guest(), reward)).error?.code).toBe("signup_required");

  const early = await member(db);
  await points(early.id, 1000, Date.now() - 2 * HOUR);
  expect((await claim(early.browser, reward)).error).toMatchObject({ code: "not_eligible", details: { reason: "reached_before_start" } });
  const low = await member(db);
  await points(low.id, 999);
  wait(1000);
  expect((await claim(low.browser, reward)).error).toMatchObject({ details: { reason: "level_not_reached" } });

  await points(low.id, 1);
  const { campaign: view } = await low.browser.ok<CurrentCampaigns>("GET", "campaigns/current");
  expect(view).toMatchObject({ phase: "running", tiers: [{ remaining: 5, my: { can_claim: true, claim_status: null } }] });
  const first = await claim(low.browser, reward);
  expect(first.body).toMatchObject({ status: "pending", code: null, campaign_name: "เปิดตัว" });
  expect((await claim(low.browser, reward)).body.id).toBe(first.body.id);
  expect((await db.collection("reward_tier").findOne({ _id: reward }))!.claimed_count).toBe(1);

  const unverified = await member(db);
  await points(unverified.id, 1000);
  await db.collection("user").updateOne({ email: unverified.login.email }, { $set: { emailVerified: false } });
  expect((await claim(unverified.browser, reward)).error?.code).toBe("email_unverified");
  const staff = await member(db);
  await points(staff.id, 1000);
  await db.collection("user_profile").updateOne({ _id: staff.id }, { $set: { role: "editor" } });
  expect((await claim(staff.browser, reward)).error?.code).toBe("not_eligible");

  // Over: points earned later do not count, but earlier ones may still be claimed until the last day.
  const [late, inTime] = [await member(db), await member(db)];
  await points(inTime.id, 1000);
  wait(2 * HOUR);
  await points(late.id, 1000);
  expect((await claim(late.browser, reward)).error).toMatchObject({ details: { reason: "level_not_reached" } });
  await db.collection("campaign").updateOne({ _id: running }, { $set: { status: "paused" } });
  expect((await claim(inTime.browser, reward)).error?.code).toBe("campaign_paused");
  await db.collection("campaign").updateOne({ _id: running }, { $set: { status: "published" } });
  expect((await claim(inTime.browser, reward)).status).toBe(200);
  wait(8 * 24 * HOUR);
  for (const { browser, login } of [inTime, late]) await browser.ok("POST", "auth/sign-in/email", login); // sessions last 7 days
  const again = await inTime.browser.call("POST", `rewards/${reward}/claim`);
  expect(again.status).toBe(200); // already claimed: still their own claim
  expect((await claim(late.browser, reward)).error?.code).toBe("campaign_over");
});

test("eight players rush for three codes: three codes, each to one player", async () => {
  const running = await campaign();
  const reward = await tier(running, { reward_type: "digital_code", quota: 3 });
  for (const code of ["AAA", "BBB", "CCC"]) await add("reward_code", { tier_id: reward, code_encrypted: encryptCode(code), claim_id: null });
  const players = [];
  for (let i = 0; i < 8; i++) players.push(await member(db));
  for (const player of players) await points(player.id, 1000);
  wait(1000);
  const replies = await Promise.all(players.map((player) => claim(player.browser, reward)));
  expect(replies.filter((r) => r.status === 200)).toHaveLength(3);
  expect(replies.filter((r) => r.error?.code === "sold_out")).toHaveLength(5);
  expect(await db.collection("reward_code").countDocuments({ tier_id: reward, claim_id: { $ne: null } })).toBe(3);

  // The code appears only after approval, and only to its owner.
  const winner = players[replies.findIndex((r) => r.status === 200)]!;
  const mine = async () => (await winner.browser.ok<{ rewards: RewardView[] }>("GET", "me/rewards")).rewards;
  expect((await mine())[0]!.code).toBeNull();
  await db.collection("reward_claim").updateOne({ user_id: winner.id }, { $set: { status: "approved" } });
  expect(["AAA", "BBB", "CCC"]).toContain((await mine())[0]!.code);

  // Leaving before approval gives the place and the code to the next player.
  const second = players[replies.findLastIndex((r) => r.status === 200)]!;
  await second.browser.ok("DELETE", "me");
  const loser = players[replies.findIndex((r) => r.status !== 200)]!;
  wait(61_000);
  expect((await claim(loser.browser, reward)).status).toBe(200);
});

test("an in-game badge is delivered at once", async () => {
  const badge = await add("badge", { name: "Badge พิเศษ", description: "จากกิจกรรม", image_file: null, status: "published" });
  const reward = await tier(await campaign({ count_existing: true }), { reward_type: "in_game", badge_id: badge });
  const { browser, id } = await member(db);
  await points(id, 5000, Date.now() - 5 * HOUR);
  expect((await claim(browser, reward)).body).toMatchObject({ status: "delivered", badge: { name: "Badge พิเศษ" } });
  expect(await db.collection("user_badge").countDocuments({ user_id: id, badge_id: badge, source: "reward" })).toBe(1);
});
