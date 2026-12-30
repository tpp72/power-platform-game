import "server-only";
import type { Document, ObjectId } from "mongodb";
import type { Leaderboard, Period, RankRow, WorldCode } from "../../shared/api-types.ts";
import type { Player } from "../auth/player.ts";
import type { LeaderboardScore, UserProfile } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { notFound } from "../http/errors.ts";
import { periodKeys } from "../scoring/periods.ts";

const TOP = 100;
const FRESH_MS = 30_000;

/** Guests, staff, suspended, unverified and deleted accounts are never ranked. */
const RANKED = { role: "player", status: "active", is_guest: false, email_verified: true, deleted_at: null };
const isRanked = (p: UserProfile) => p.role === "player" && p.status === "active" && !p.is_guest && p.email_verified && !p.deleted_at;
const joinRanked: Document[] = [
  {
    $lookup: {
      from: "user_profile", localField: "user_id", foreignField: "_id", as: "profile",
      pipeline: [{ $match: RANKED }, { $project: { nickname: 1, avatar: 1 } }],
    },
  },
  { $unwind: "$profile" },
];

type Joined = { user_id: ObjectId; points: number; level: number; profile: { nickname: string; avatar: string | null } };
type Entry = Omit<RankRow, "is_me"> & { userId: string };
const cache = new Map<string, { until: number; entries: Promise<Entry[]> }>();
export const clearLeaderboardCache = () => cache.clear();

async function loadTop(data: Data, match: Pick<LeaderboardScore, "period_type" | "period_key" | "world_id">): Promise<Entry[]> {
  const rows = await data.table("leaderboard_score").aggregate<Joined>({ ...match, points: { $gt: 0 } }, [
    { $sort: { points: -1, reached_at: 1, user_id: 1 } },
    ...joinRanked,
    { $limit: TOP },
    { $lookup: { from: "user_stats", localField: "user_id", foreignField: "user_id", as: "stats" } },
    { $project: { user_id: 1, points: 1, profile: 1, level: { $ifNull: [{ $first: "$stats.level" }, 1] } } },
  ]);
  return rows.map((row, i) => ({
    rank: i + 1, nickname: row.profile.nickname, avatar: row.profile.avatar, level: row.level, points: row.points,
    userId: row.user_id.toHexString(),
  }));
}

async function ownRow(data: Data, player: Player, match: Pick<LeaderboardScore, "period_type" | "period_key" | "world_id">): Promise<RankRow | null> {
  if (!isRanked(player.profile)) return null;
  const mine = await data.owned("leaderboard_score", player.id).findOne({ ...match, points: { $gt: 0 } });
  if (!mine) return null;
  const [ahead] = await data.table("leaderboard_score").aggregate<{ n: number }>(
    {
      ...match,
      $or: [
        { points: { $gt: mine.points } },
        { points: mine.points, reached_at: { $lt: mine.reached_at } },
        { points: mine.points, reached_at: mine.reached_at, user_id: { $lt: player.id } },
      ],
    },
    [...joinRanked, { $count: "n" }],
  );
  const stats = await data.owned("user_stats", player.id).findOne({});
  const { nickname, avatar } = player.profile;
  return { rank: (ahead?.n ?? 0) + 1, nickname, avatar, level: stats?.level ?? 1, points: mine.points, is_me: true };
}

export async function leaderboard(data: Data, player: Player | null, period: Period, worldCode: string | null, now: Date): Promise<Leaderboard> {
  const world = worldCode ? await data.table("world").findOne({ code: worldCode }) : null;
  if (worldCode && !world) throw notFound("โลกนี้");
  const match = { period_type: period, period_key: periodKeys(now)[period], world_id: world?._id ?? null };
  const key = `${match.period_type}:${match.period_key}:${world?.code ?? "*"}`;
  let cached = cache.get(key);
  if (!cached || cached.until <= now.getTime()) {
    for (const [old, { until }] of cache) if (until <= now.getTime()) cache.delete(old);
    const entries = loadTop(data, match);
    entries.catch(() => cache.delete(key)); // never keep a failure
    cached = { until: now.getTime() + FRESH_MS, entries };
    cache.set(key, cached);
  }
  const [entries, me] = await Promise.all([cached.entries, player ? ownRow(data, player, match) : null]);
  const myId = player?.id.toHexString();
  return {
    period, period_key: match.period_key, world: (world?.code as WorldCode | undefined) ?? null,
    rows: entries.map(({ userId, ...row }) => ({ ...row, is_me: userId === myId })), me,
  };
}
