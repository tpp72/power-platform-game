import "server-only";
import type { Period } from "../../shared/api-types.ts";

const DAY_MS = 86_400_000;
const THAI_OFFSET_MS = 7 * 3_600_000; // no daylight saving

/** Ranking periods in Thai time: `2026-W53`, `2026-12` and `all`. Weeks start on Monday (ISO 8601). */
export function periodKeys(at: Date): Record<Period, string> {
  const thai = new Date(at.getTime() + THAI_OFFSET_MS);
  const day = Date.UTC(thai.getUTCFullYear(), thai.getUTCMonth(), thai.getUTCDate());
  // The ISO week belongs to the year of its Thursday.
  const thursday = new Date(day + (4 - (thai.getUTCDay() || 7)) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return {
    week: `${year}-W${String(week).padStart(2, "0")}`,
    month: `${thai.getUTCFullYear()}-${String(thai.getUTCMonth() + 1).padStart(2, "0")}`,
    all: "all",
  };
}

/** Start and end (exclusive) of the week and month that hold a moment. */
export function periodRanges(at: Date): Record<Exclude<Period, "all">, { from: Date; to: Date }> {
  const thai = new Date(at.getTime() + THAI_OFFSET_MS);
  const [year, month, date] = [thai.getUTCFullYear(), thai.getUTCMonth(), thai.getUTCDate()];
  const monday = Date.UTC(year, month, date - ((thai.getUTCDay() || 7) - 1));
  const real = (ms: number) => new Date(ms - THAI_OFFSET_MS);
  return {
    week: { from: real(monday), to: real(monday + 7 * DAY_MS) },
    month: { from: real(Date.UTC(year, month, 1)), to: real(Date.UTC(year, month + 1, 1)) },
  };
}
