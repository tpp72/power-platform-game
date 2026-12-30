import assert from "node:assert/strict";
import { ObjectId, type Db, type Document, type MongoClient } from "mongodb";
import { setupDatabase } from "./setup.ts";

type Check = (db: Db, client: MongoClient) => Promise<void>;

const DUPLICATE = 11000;
const INVALID = 121;
const oid = () => new ObjectId();
const now = () => new Date();
const row = (fields: Document): Document => ({ ...fields, created_at: now(), updated_at: now() });
const live = (fields: Document): Document => row({ deleted_at: null, deleted_by: null, ...fields });

const profile = (nickname: string, extra: Document = {}) =>
  live({
    auth_user_id: oid(), nickname, nickname_key: nickname.toLowerCase(), avatar: null, role: "player",
    status: "active", settings: {}, email_verified: false, is_guest: false, guest_expires_at: null,
    erase_due_at: null, erased_at: null, ...extra,
  });
const answerStep = (step_no: number, extra: Document = {}) => ({
  step_no, opened_at: null, deadline_at: null, draft: null, answer: null, is_correct: null, points: 0, ...extra,
});
const attempt = (extra: Document = {}) =>
  live({
    user_id: oid(), stage_id: oid(), mission_version_id: oid(), rule_version_id: oid(), round_no: 1,
    clue_cost: 0, last_seen_at: now(), status: "active", finished_at: null, result: null,
    steps: [answerStep(1)], ...extra,
  });
const ledger = (extra: Document = {}) =>
  row({
    user_id: oid(), world_id: null, points: 100, source_type: "attempt_net",
    source_key: `attempt:${oid()}:net`, effective_at: now(), ...extra,
  });
const score = (extra: Document = {}) =>
  live({
    period_type: "all", period_key: "all", world_id: null, user_id: oid(), points: 10, reached_at: now(), ...extra,
  });
const tier = (extra: Document = {}) =>
  live({
    campaign_id: oid(), required_level: 2, required_points: 1000, reward_type: "digital_code", badge_id: null,
    quota: 5, claimed_count: 0, ...extra,
  });
const missionStep = (step_no: number) => ({
  step_no, type: "place", difficulty: "easy", time_limit_s: 60, public_data: {}, grading_data: {},
});
const missionVersion = (extra: Document = {}) =>
  live({
    mission_id: oid(), version_no: 1, start_canvas: null, dataset: null, status: "draft", author_id: oid(),
    reviewer_id: null, steps: [missionStep(1), missionStep(2)], ...extra,
  });

const refused = (work: Promise<unknown>, code: number) =>
  assert.rejects(work, (error: { code?: number; message?: string }) => {
    assert.equal(error.code, code, error.message);
    return true;
  });

/** Names of the indexes a query plan uses, or COLLSCAN. */
async function planOf(db: Db, collection: string, filter: Document): Promise<string> {
  const plan = await db.collection(collection).find(filter).explain("queryPlanner");
  const winning = JSON.stringify(plan.queryPlanner.winningPlan);
  if (winning.includes("COLLSCAN")) return "COLLSCAN";
  return [...winning.matchAll(/"indexName":"([^"]+)"/g)].map((m) => m[1]).join(",");
}

/** Every check creates its own rows, so checks do not depend on each other. */
export const checks: Record<string, Check> = {
  "รันตั้งค่าซ้ำแล้วไม่มีอะไรเปลี่ยน": async (db) => {
    assert.deepEqual(await setupDatabase(db), { created: [], updated: [], unknownIndexes: [] });
  },

  "ชื่อเล่นไม่ซ้ำ แต่ใช้ใหม่ได้หลัง Soft Delete และกู้คืนชนกันไม่ได้": async (db) => {
    const users = db.collection("user_profile");
    const first = await users.insertOne(profile("Nine"));
    await refused(users.insertOne(profile("NINE")), DUPLICATE);
    await users.updateOne({ _id: first.insertedId }, { $set: { deleted_at: now(), deleted_by: oid() } });
    await users.insertOne(profile("nine"));
    await refused(users.updateOne({ _id: first.insertedId }, { $set: { deleted_at: null } }), DUPLICATE);
  },

  "การค้นหาใช้ดัชนีแบบมีเงื่อนไขจริง": async (db) => {
    const id = oid();
    assert.equal(await planOf(db, "user_profile", { nickname_key: "x", deleted_at: null }), "nickname_key_1_uq_partial");
    assert.equal(
      await planOf(db, "user_profile", { is_guest: true, guest_expires_at: { $lt: now() } }),
      "guest_expires_at_1_partial",
    );
    assert.equal(
      await planOf(db, "user_profile", { erased_at: null, erase_due_at: { $lt: now() } }),
      "erase_due_at_1_partial",
    );
    assert.equal(
      await planOf(db, "attempt", { status: "active", last_seen_at: { $lt: now() } }),
      "last_seen_at_1_partial",
    );
    assert.notEqual(await planOf(db, "reward_code", { tier_id: id, claim_id: null, deleted_at: null }), "COLLSCAN");
  },

  "กดเริ่มรอบพร้อมกัน 10 ครั้งได้รอบเดียว": async (db) => {
    const user_id = oid();
    const stage_id = oid();
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        db.collection("attempt").insertOne(attempt({ user_id, stage_id, round_no: i + 1 }))),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    await db.collection("attempt").updateOne({ user_id, stage_id }, { $set: { status: "finished", finished_at: now() } });
    await db.collection("attempt").insertOne(attempt({ user_id, stage_id, round_no: 99 }));
  },

  "เปิดฉากค้างได้ 1 รายการต่อด่าน": async (db) => {
    const run = { user_id: oid(), stage_id: oid(), clues_this_run: [] };
    const runs = db.collection("stage_run");
    await runs.insertOne(live({ ...run, end_reason: "door", ended_at: now() }));
    await runs.insertOne(live({ ...run, end_reason: null, ended_at: null }));
    await refused(runs.insertOne(live({ ...run, end_reason: null, ended_at: null })), DUPLICATE);
    await refused(runs.insertOne(live({ ...run, end_reason: "door", ended_at: null })), INVALID);
  },

  "ส่งคำตอบขั้นเดิมพร้อมกันบันทึกได้ครั้งเดียว": async (db) => {
    const { insertedId } = await db.collection("attempt").insertOne(attempt());
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        db.collection("attempt").updateOne(
          { _id: insertedId, status: "active", steps: { $elemMatch: { step_no: 1, answer: null } } },
          { $set: { "steps.$.answer": { s1: `c${i}` } } },
        )),
    );
    assert.equal(results.reduce((sum, r) => sum + r.modifiedCount, 0), 1);
  },

  "แต้มรายการเดิมบันทึกซ้ำไม่ได้": async (db) => {
    const source_key = `attempt:${oid()}:net`;
    await db.collection("point_ledger").insertOne(ledger({ source_key }));
    await refused(db.collection("point_ledger").insertOne(ledger({ source_key })), DUPLICATE);
  },

  "Transaction ที่ล้มเหลวไม่เหลือข้อมูลค้าง": async (db, client) => {
    const source_key = `attempt:${oid()}:net`;
    const user_id = oid();
    await db.collection("point_ledger").insertOne(ledger({ source_key }));
    const work = client.withSession((session) =>
      session.withTransaction(async () => {
        await db.collection("user_stats").insertOne(live({ user_id, total_points: 100, level: 1 }), { session });
        await db.collection("point_ledger").insertOne(ledger({ source_key, user_id }), { session });
      }));
    await refused(work, DUPLICATE);
    assert.equal(await db.collection("user_stats").countDocuments({ user_id }), 0);
  },

  "อันดับรวมมีได้ 1 แถวต่อผู้เล่นต่อช่วงเวลา": async (db) => {
    const user_id = oid();
    await db.collection("leaderboard_score").insertOne(score({ user_id }));
    await refused(db.collection("leaderboard_score").insertOne(score({ user_id })), DUPLICATE);
    await db.collection("leaderboard_score").insertOne(score({ user_id, world_id: oid() }));
  },

  "แย่งรางวัลพร้อมกัน 20 คนแจกไม่เกิน 5 สิทธิ์": async (db) => {
    const tiers = db.collection("reward_tier");
    const { insertedId } = await tiers.insertOne(tier());
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        tiers.updateOne(
          { _id: insertedId, $expr: { $lt: ["$claimed_count", "$quota"] } },
          { $inc: { claimed_count: 1 } },
        )),
    );
    assert.equal(results.reduce((sum, r) => sum + r.modifiedCount, 0), 5);
    await refused(tiers.updateOne({ _id: insertedId }, { $inc: { claimed_count: 1 } }), INVALID);
  },

  "โค้ดรางวัล 1 โค้ดผูกได้ 1 คำขอ": async (db) => {
    const codes = db.collection("reward_code");
    const claim_id = oid();
    const code = (claim: ObjectId | null) => live({ tier_id: oid(), code_encrypted: "x", claim_id: claim });
    await codes.insertMany([code(null), code(null), code(claim_id)]);
    await refused(codes.insertOne(code(claim_id)), DUPLICATE);
  },

  "เผยแพร่กิจกรรมช่วงเวลาซ้อนกันพร้อมกันได้รายการเดียว": async (db, client) => {
    const starts_at = new Date("2027-01-01T00:00:00Z");
    const ends_at = new Date("2027-01-31T00:00:00Z");
    const publish = (name: string) =>
      client.withSession((session) =>
        session.withTransaction(async () => {
          await db.collection("system_lock").updateOne({ name: "campaign_schedule" }, { $inc: { version: 1 } }, { session });
          const overlap = await db.collection("campaign").findOne(
            { status: { $ne: "draft" }, starts_at: { $lt: ends_at }, ends_at: { $gt: starts_at } },
            { session },
          );
          if (overlap) throw new Error("overlap");
          await db.collection("campaign").insertOne(
            live({ name, starts_at, ends_at, claim_until: ends_at, count_existing: false, status: "published" }),
            { session },
          );
        }));
    const results = await Promise.allSettled(["a", "b", "c", "d"].map(publish));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    for (const r of results) if (r.status === "rejected") assert.equal(r.reason.message, "overlap");
  },

  "ข้อมูลผิดรูปบันทึกไม่ได้": async (db) => {
    const users = db.collection("user_profile");
    await refused(users.insertOne(profile("hasemail", { email: "x@example.test" })), INVALID);
    await refused(users.insertOne(profile("badrole", { role: "owner" })), INVALID);
    const withoutDeletedAt = profile("nodeleted");
    delete withoutDeletedAt.deleted_at;
    await refused(users.insertOne(withoutDeletedAt), INVALID);
    await refused(db.collection("leaderboard_score").insertOne(score({ points: -1 })), INVALID);
    await refused(db.collection("point_ledger").insertOne(ledger({ points: 1.5 })), INVALID);
    await db.collection("point_ledger").insertOne(ledger({ points: -50, source_type: "admin_adjustment" }));
  },

  "ผืนงานเกิน 64 KB บันทึกไม่ได้": async (db) => {
    const withDraft = (size: number) => attempt({ steps: [answerStep(1, { draft: { x: "a".repeat(size) } })] });
    await db.collection("attempt").insertOne(withDraft(60 * 1024));
    await refused(db.collection("attempt").insertOne(withDraft(65 * 1024)), INVALID);
  },

  "ภารกิจตรวจงานตนเองไม่ได้ และเลขขั้นซ้ำไม่ได้": async (db) => {
    const versions = db.collection("mission_version");
    const author_id = oid();
    await versions.insertOne(missionVersion({ author_id, reviewer_id: oid() }));
    await refused(versions.insertOne(missionVersion({ author_id, reviewer_id: author_id })), INVALID);
    await refused(versions.insertOne(missionVersion({ steps: [missionStep(1), missionStep(1)] })), INVALID);
  },
};
