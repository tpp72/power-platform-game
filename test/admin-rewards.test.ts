import { ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { CurrentCampaigns, RewardView } from "../src/shared/api-types.ts";
import { Browser, member, staff, startServer, wait } from "./api-helper.ts";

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
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const code = async (method: string, path: string, body?: unknown) => (await admin.browser.call(method, path, body)).error?.code;
const ok = (method: string, path: string, body?: unknown) => admin.browser.ok<any>(method, path, body);
const points = (user_id: ObjectId, amount: number) => {
  const now = new Date();
  return db.collection("point_ledger").insertOne({
    user_id, world_id: null, points: amount, source_type: "admin_adjustment", source_key: String(new ObjectId()), effective_at: now, created_at: now, updated_at: now,
  });
};

test("a campaign runs from draft to delivered rewards", async () => {
  const made = await ok("POST", "admin/campaigns", { name: "=ปีใหม่", starts_at: at(1), ends_at: at(48) });
  expect(Date.parse(made.claim_until) - Date.parse(made.ends_at)).toBe(7 * 24 * HOUR);
  const path = `admin/campaigns/${made.id}`;
  expect(await code("POST", `${path}/publish`)).toBe("content_invalid");
  expect(await code("POST", `${path}/tiers`, { required_level: 99, reward_type: "physical", quota: 1 })).toBe("invalid_input");
  expect(await code("POST", `${path}/tiers`, { required_level: 2, reward_type: "in_game", quota: 1 })).toBe("invalid_input");
  const tier = await ok("POST", `${path}/tiers`, { required_level: 2, reward_type: "digital_code", quota: 2 });
  const codes = `admin/reward-tiers/${tier.id}/codes`;
  expect((await admin.browser.call("POST", codes, { codes: ["A-1", "A-2", "A-1"] })).error).toMatchObject({ code: "duplicate", details: { lines: [3] } });
  await ok("POST", codes, { codes: ["A-1"] });
  expect((await admin.browser.call("POST", codes, { codes: ["A-9", "A-1"] })).error).toMatchObject({ code: "duplicate", details: { lines: [2] } });
  expect(await code("POST", `${path}/publish`)).toBe("content_invalid"); // one code for two places
  expect(await ok("POST", codes, { codes: ["A-2"] })).toMatchObject({ codes_free: 2 });
  await ok("POST", `${path}/publish`);
  expect(JSON.stringify(await db.collection("audit_log").find().toArray())).not.toContain("A-1");

  // Not started yet: it may still be taken back.
  await ok("POST", `${path}/unpublish`);
  await ok("PATCH", path, { name: "=ปีใหม่ 2027" });
  await ok("POST", `${path}/publish`);
  expect(await code("PATCH", path, { starts_at: at(3) })).toBe("wrong_status");
  expect(await code("PATCH", path, { ends_at: at(20) })).toBe("wrong_status");
  expect(await code("PATCH", `admin/reward-tiers/${tier.id}`, { quota: 1 })).toBe("wrong_status");
  expect(await code("PATCH", `admin/reward-tiers/${tier.id}`, { quota: 3 })).toBe("content_invalid");
  expect(await code("DELETE", path, { reason })).toBe("wrong_status");

  wait(2 * HOUR);
  const players = [await member(db), await member(db), await member(db)];
  for (const player of players) await points(player.id, tier.required_points);
  wait(1000);
  const claims = [];
  for (const player of players.slice(0, 2)) claims.push(await player.browser.ok<RewardView>("POST", `rewards/${tier.id}/claim`));
  expect((await players[2]!.browser.call("POST", `rewards/${tier.id}/claim`)).error?.code).toBe("sold_out");

  const detail = await ok("GET", `admin/reward-claims/${claims[0]!.id}`);
  expect(detail).toMatchObject({ status: "pending", player: { email: players[0]!.login.email, answer_speed: { fast_answers: 0 } } });
  expect(JSON.stringify(detail)).not.toMatch(/A-[12]|auth_user_id/);
  expect(await code("POST", `admin/reward-claims/${claims[0]!.id}/deliver`)).toBe("wrong_status");
  await ok("POST", `admin/reward-claims/${claims[0]!.id}/approve`);
  await ok("POST", `admin/reward-claims/${claims[0]!.id}/deliver`);
  expect((await players[0]!.browser.ok<any>("GET", "me/rewards")).rewards[0].code).toMatch(/^A-[12]$/);
  await ok("POST", `admin/reward-claims/${claims[1]!.id}/reject`, { reason });
  expect(await code("POST", `admin/reward-claims/${claims[1]!.id}/approve`)).toBe("wrong_status");
  expect((await players[1]!.browser.ok<any>("GET", "me/rewards")).rewards[0]).toMatchObject({ status: "rejected", reason, code: null });
  expect((await players[2]!.browser.call("POST", `rewards/${tier.id}/claim`)).status).toBe(200); // the place went to the next one

  const { response, text } = await admin.browser.call("GET", `admin/reward-claims/export?campaign_id=${made.id}&status=delivered`);
  expect(response.headers.get("content-type")).toContain("text/csv");
  const [, line, ...rest] = text.trimEnd().split("\r\n");
  expect(line).toContain(`"'=ปีใหม่ 2027","2","digital_code"`); // Excel must not run it as a formula
  expect(line).toContain(players[0]!.login.email);
  expect(rest).toEqual([]);
  expect(await db.collection("audit_log").countDocuments({ action: "reward_claim.export", actor_id: admin.id })).toBe(1);

  await ok("POST", `${path}/pause`);
  expect((await new Browser().ok<CurrentCampaigns>("GET", "campaigns/current")).campaign?.phase).toBe("paused");
  await ok("POST", `${path}/resume`);
  const closed = await ok("POST", `${path}/close`);
  expect(closed).toMatchObject({ status: "closed" });
  expect((await new Browser().ok<CurrentCampaigns>("GET", "campaigns/current"))).toMatchObject({ campaign: null, claiming: [{ id: made.id }] });
  expect(await code("PATCH", path, { ends_at: at(90) })).toBe("wrong_status");
  expect(await code("POST", `${path}/explode`)).toBe("not_found");
});

test("two campaigns published at once cannot overlap", async () => {
  const ids = [];
  for (const name of ["ก", "ข"]) {
    const { id } = await ok("POST", "admin/campaigns", { name, starts_at: at(100), ends_at: at(200) });
    await ok("POST", `admin/campaigns/${id}/tiers`, { required_level: 2, reward_type: "physical", quota: 1 });
    ids.push(id);
  }
  const replies = await Promise.all(ids.map((id) => admin.browser.call("POST", `admin/campaigns/${id}/publish`)));
  expect(replies.map((reply) => reply.error?.code ?? "ok").sort()).toEqual(["ok", "schedule_overlap"]);
  const loser = ids[replies.findIndex((reply) => reply.status !== 200)]!;
  await ok("DELETE", `admin/campaigns/${loser}`, { reason });
  await ok("POST", `admin/deleted/campaigns/${loser}/restore`, { reason });
  expect(await ok("GET", `admin/campaigns/${loser}`)).toMatchObject({ status: "draft", tiers: [{ quota: 1 }] });
});
