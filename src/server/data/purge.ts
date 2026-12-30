import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { ObjectId, type Db, type MongoClient } from "mongodb";
import { getAppDb } from "../../db/app.ts";
import { createClient } from "../../db/client.ts";
import type { TableName } from "./rows.ts";
import { Data } from "./table.ts";

/** Children before the profile. System Design 3.5. */
const GUEST_ROWS: TableName[] = [
  "player_clue", "point_ledger", "leaderboard_score", "user_achievement", "user_badge",
  "attempt", "stage_run", "player_stage", "user_stats", "consent",
];
const ORPHAN_AFTER_MS = 24 * 3_600_000;

const store = globalThis as typeof globalThis & { purgeMongoClient?: MongoClient };

/**
 * The only connection allowed to remove game rows. MONGODB_PURGE_URI names a database user with that right;
 * without it the app's own user is tried, which works locally but not with the `webApp` role.
 */
async function purgeDb(): Promise<Db> {
  const uri = process.env.MONGODB_PURGE_URI?.trim();
  const app = await getAppDb();
  if (!uri) return app;
  if (!store.purgeMongoClient) {
    store.purgeMongoClient = createClient(uri, { maxPoolSize: 2, maxIdleTimeMS: 5_000, serverSelectionTimeoutMS: 5_000 });
    attachDatabasePool(store.purgeMongoClient);
  }
  return store.purgeMongoClient.db(app.databaseName);
}

const authId = (id: string) => (ObjectId.isValid(id) ? new ObjectId(id) : id) as ObjectId;

/** Removes the temporary account and its sessions. Safe to repeat. */
async function purgeAuthUser(db: Db, id: string): Promise<void> {
  await db.collection("session").deleteMany({ userId: authId(id) });
  await db.collection("account").deleteMany({ userId: authId(id) });
  await db.collection("user").deleteOne({ _id: authId(id), isAnonymous: true });
}

/** Permanently removes one Guest. Returns false when the Guest signed up in the meantime. */
export async function purgeGuest(userId: ObjectId, now: Date, { onRequest = false } = {}): Promise<boolean> {
  const db = await purgeDb();
  const authUserId = await db.client.withSession((session) =>
    session.withTransaction(async () => {
      // Touching the profile first makes a simultaneous sign-up conflict with this transaction.
      const profile = await db.collection("user_profile").findOneAndUpdate(
        { _id: userId, is_guest: true, ...(onRequest ? {} : { guest_expires_at: { $lte: now } }) },
        { $set: { updated_at: now } }, { session },
      );
      if (!profile) return null;
      for (const name of GUEST_ROWS) await db.collection(name).deleteMany({ user_id: userId }, { session });
      await db.collection("user_profile").deleteOne({ _id: userId, is_guest: true }, { session });
      return String(profile.auth_user_id);
    }));
  if (authUserId === null) return false;
  await purgeAuthUser(db, authUserId);
  return true;
}

/** Temporary accounts whose profile is gone, left by a clean-up that stopped half-way. */
export async function purgeOrphanGuests(now: Date, limit: number): Promise<number> {
  const db = await purgeDb();
  const old = await db.collection("user").find(
    { isAnonymous: true, createdAt: { $lt: new Date(now.getTime() - ORPHAN_AFTER_MS) } }, { projection: { _id: 1 }, limit },
  ).toArray();
  const ids = old.map((user) => String(user._id));
  const alive = await db.collection("user_profile").find({ auth_user_id: { $in: ids } }, { projection: { auth_user_id: 1 } }).toArray();
  const kept = new Set(alive.map((profile) => String(profile.auth_user_id)));
  const orphans = ids.filter((id) => !kept.has(id));
  for (const id of orphans) await purgeAuthUser(db, id);
  return orphans.length;
}

/**
 * Erases the personal data of a deleted account: nickname, avatar, settings, email, password and linked accounts.
 * One transaction, so an Admin restoring the account at the same moment gets either all of it back or none.
 */
export async function eraseAccount(userId: ObjectId, now: Date): Promise<boolean> {
  return new Data(await purgeDb()).transaction(async (tx) => {
    const label = `deleted-${userId}`;
    const erased = await tx.table("user_profile").withDeleted().update(
      { _id: userId, erased_at: null, erase_due_at: { $lte: now }, deleted_at: { $ne: null } },
      { $set: { nickname: label, nickname_key: label, avatar: null, settings: {}, email_verified: false, erased_at: now } },
    );
    if (!erased) return false;
    const { db, session } = tx;
    const id = authId(erased.auth_user_id);
    await db.collection("session").deleteMany({ userId: id }, { session });
    await db.collection("account").deleteMany({ userId: id }, { session });
    await db.collection("twoFactor").deleteMany({ userId: id }, { session });
    await db.collection("user").updateOne(
      { _id: id },
      { $set: { email: `${id}@erased.invalid`, name: "erased", image: null, emailVerified: false, updatedAt: now } }, { session },
    );
    await tx.table("audit_log").insert({
      actor_id: null, action: "account.erase", target: { collection: "user_profile", id: userId },
      old_value: null, new_value: null, reason: "ครบ 28 วันหลังขอลบ", at: now,
    });
    return true;
  });
}
