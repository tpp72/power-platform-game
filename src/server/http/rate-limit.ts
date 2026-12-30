import "server-only";
import { isDuplicate, type Data } from "../data/table.ts";
import { ApiError } from "./errors.ts";

export interface Limit { name: string; max: number; windowS: number; by: "ip" | "player" }

/** System Design, section 8.3. Tune after the load test. */
export const LIMITS = {
  guest: { name: "guest", max: 30, windowS: 3600, by: "ip" },
  step: { name: "step", max: 30, windowS: 60, by: "player" },
  search: { name: "search", max: 20, windowS: 60, by: "player" },
  draft: { name: "draft", max: 10, windowS: 60, by: "player" },
  leaderboard: { name: "leaderboard", max: 300, windowS: 60, by: "ip" },
  claim: { name: "claim", max: 5, windowS: 60, by: "player" },
  // Not in the document: protects the heavier account actions.
  secondStep: { name: "second-step", max: 5, windowS: 60, by: "player" },
  account: { name: "account", max: 10, windowS: 60, by: "player" },
} as const satisfies Record<string, Limit>;

/** Counts one call in a fixed window shared by every server instance. */
export async function countCall(data: Data, limit: Limit, who: string, now = new Date()): Promise<void> {
  const windowMs = limit.windowS * 1000;
  const window = Math.floor(now.getTime() / windowMs);
  const ends = (window + 1) * windowMs;
  const hit = () =>
    data.table("rate_limit").update(
      { key: `${limit.name}:${who}:${window}` },
      { $inc: { count: 1 }, $setOnInsert: { expires_at: new Date(ends) } },
      { upsert: true },
    );
  // Two first calls at once can both try to insert; the loser then finds the row.
  const row = await hit().catch((error: unknown) => (isDuplicate(error) ? hit() : Promise.reject(error)));
  if (row!.count > limit.max) {
    const retryAfter = Math.max(1, Math.ceil((ends - now.getTime()) / 1000));
    throw new ApiError(429, "rate_limited", "เรียกถี่เกินไป รอสักครู่แล้วลองใหม่", { retry_after_s: retryAfter }, {
      "Retry-After": String(retryAfter),
    });
  }
}
