import "server-only";
import type { ObjectId } from "mongodb";
import { eraseAccount, purgeGuest, purgeOrphanGuests } from "../data/purge.ts";
import type { Data } from "../data/table.ts";
import { updateAchievements } from "../scoring/achievements.ts";
import { finishAttempt, RESUME_MS } from "../scoring/finish.ts";

export type JobReport = Record<string, number>;

/** One failure must not stop the rest. Failed rows are picked up again by the next run. */
async function each<T>(name: string, rows: T[], work: (row: T) => Promise<boolean>): Promise<JobReport> {
  const report = { done: 0, skipped: 0, failed: 0 };
  for (const row of rows) {
    try {
      report[(await work(row)) ? "done" : "skipped"]++;
    } catch (error) {
      report.failed++;
      console.error(`job ${name}:`, error instanceof Error ? error.name : "unknown", (error as { code?: unknown }).code ?? "");
    }
  }
  return report;
}

export const JOBS = {
  /** Every 5 minutes: closes rounds nobody has touched for 30 minutes. */
  "expire-attempts": async (data: Data, now: Date) => {
    const stale = await data.table("attempt").find(
      { status: "active", last_seen_at: { $lte: new Date(now.getTime() - RESUME_MS) } },
      { sort: { last_seen_at: 1 }, limit: 200, projection: { user_id: 1 } },
    );
    return each("expire-attempts", stale, async ({ _id, user_id }) =>
      (await finishAttempt(data, user_id, _id, now, true)).status === "finished");
  },
  /** Every hour: permanently removes Guests who did not sign up within 24 hours. */
  "delete-guests": async (data: Data, now: Date) => {
    const guests = await data.table("user_profile").find(
      { is_guest: true, guest_expires_at: { $lte: now } }, { limit: 500, projection: { _id: 1 } },
    );
    const report = await each("delete-guests", guests, ({ _id }) => purgeGuest(_id, now));
    return { ...report, orphans: await purgeOrphanGuests(now, 500) };
  },
  /** Every day: erases personal data of accounts deleted 28 days ago. */
  "erase-accounts": async (data: Data, now: Date) => {
    const due = await data.table("user_profile").withDeleted().find(
      { erased_at: null, erase_due_at: { $lte: now }, deleted_at: { $ne: null } }, { limit: 200, projection: { _id: 1 } },
    );
    return each("erase-accounts", due, ({ _id }) => eraseAccount(_id, now));
  },
  /** Every hour: counts newly published achievements from what members have already played, 500 at a time. */
  "count-achievements": async (data: Data, now: Date) => {
    const published = await data.table("achievement").find({ status: "published" });
    const ids = published.map((row) => row._id);
    const behind = await data.table("user_profile").aggregate<{ _id: ObjectId }>({ is_guest: false }, [
      {
        $lookup: {
          from: "user_achievement", localField: "_id", foreignField: "user_id", as: "counted",
          pipeline: [{ $match: { achievement_id: { $in: ids } } }, { $project: { _id: 1 } }],
        },
      },
      { $match: { $expr: { $lt: [{ $size: "$counted" }, ids.length] } } }, { $limit: 500 }, { $project: { _id: 1 } },
    ]);
    const metrics = [...new Set(published.map((row) => row.metric))];
    return each("count-achievements", behind, async ({ _id }) => {
      await data.transaction((tx) => updateAchievements(tx, _id, metrics, now));
      return true;
    });
  },
  /** Every night: compares saved totals with the ledger. Anything but 0 mismatches needs a person. */
  "check-points": async (data: Data) => {
    const wrong = await data.table("user_stats").aggregate<{ user_id: unknown }>({}, [
      {
        $lookup: {
          from: "point_ledger", localField: "user_id", foreignField: "user_id", as: "ledger",
          pipeline: [{ $group: { _id: null, points: { $sum: "$points" } } }],
        },
      },
      { $match: { $expr: { $ne: ["$total_points", { $ifNull: [{ $first: "$ledger.points" }, 0] }] } } },
      { $project: { user_id: 1 } },
      { $limit: 100 },
    ]);
    if (wrong.length) console.error("job check-points: แต้มไม่ตรงกับประวัติ", wrong.map((row) => String(row.user_id)).join(","));
    return { mismatches: wrong.length };
  },
} satisfies Record<string, (data: Data, now: Date) => Promise<JobReport>>;
