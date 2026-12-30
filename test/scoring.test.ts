import { expect, test } from "vitest";
import { checkNickname } from "../src/server/account/nickname.ts";
import { authEnv } from "../src/server/auth/config.ts";
import { FormulaError, formulaKey } from "../src/server/grading/formula.ts";
import { gradeAnswer, stepProblems } from "../src/server/grading/steps.ts";
import { periodKeys } from "../src/server/scoring/periods.ts";
import { currentStreak, levelFor, longestStreak, starsFor, stepPoints } from "../src/server/scoring/score.ts";

const rules = { points: { easy: 100, medium: 150, hard: 200, round_quarters: [4, 2, 1, 0] } };
const points = (difficulty: "easy" | "medium" | "hard", limit: number, left: number, streakBefore: number, roundNo = 1) =>
  stepPoints(rules, { difficulty, timeLimitMs: limit * 1000, remainingMs: left * 1000, streakBefore, roundNo });

test("points match every example in the requirement", () => {
  expect(points("easy", 60, 30, 0)).toBe(125);
  expect(points("medium", 90, 54, 2)).toBe(225);
  expect(points("medium", 90, 54, 2, 2)).toBe(112);
  expect(points("hard", 120, 24, 5)).toBe(320);
  expect(points("easy", 60, 15.6, 0)).toBe(113); // floating point gives 112
});
test("points have limits", () => {
  expect(points("easy", 60, 0, 0, 3)).toBe(25);
  expect(points("easy", 60, 60, 0, 4)).toBe(0);
  expect(points("easy", 60, 60, 0, 9)).toBe(0);
  expect(points("easy", 60, 999, 0)).toBe(150);
  expect(points("easy", 60, -2, 0)).toBe(100);
  expect(points("easy", 60, 0, 14)).toBe(150);
});
test("streaks, stars and levels", () => {
  const s = (...v: (boolean | null)[]) => v.map((is_correct) => ({ is_correct }));
  expect(longestStreak(s(true, true, false, true, null))).toBe(2);
  expect(currentStreak(s())).toBe(0);
  expect(currentStreak(s(true, false, true, true, null))).toBe(2);
  expect(currentStreak(s(true, true))).toBe(2);
  expect([5, 6, 8, 9, 10].map((n) => starsFor({ star_rules: { thresholds: [6, 8, 10] } }, false, n))).toEqual([0, 1, 2, 2, 3]);
  const levels = [{ level: 1, name: "a", min_points: 0, perk: null }, { level: 2, name: "b", min_points: 1000, perk: null }];
  expect([0, 999, 1000].map((p) => levelFor(levels, p).level)).toEqual([1, 1, 2]);
});
test("periods follow Thai time", () => {
  expect(periodKeys(new Date("2026-12-31T16:59:59Z"))).toEqual({ week: "2026-W53", month: "2026-12", all: "all" });
  expect(periodKeys(new Date("2026-12-31T17:00:00Z"))).toMatchObject({ week: "2026-W53", month: "2027-01" });
  expect(periodKeys(new Date("2027-01-03T16:59:59Z")).week).toBe("2026-W53");
  expect(periodKeys(new Date("2027-01-03T17:00:00Z")).week).toBe("2027-W01");
});

const dax = (text: string, name?: string) => formulaKey(text, { language: "dax", functions: ["SUM", "CALCULATE", "DIVIDE", "AND"], name });
const fx = (text: string) => formulaKey(text, { language: "powerfx" });

test("formulas that mean the same are equal", () => {
  expect(dax(" sum( 'Sales'[amount] ) ")).toBe(dax("SUM(Sales[Amount])"));
  expect(dax("ยอดขายรวม = SUM(Sales[Amount])", "ยอดขายรวม")).toBe(dax("SUM(Sales[Amount])"));
  expect(dax("= SUM(Sales[Amount])")).toBe(dax("SUM(Sales[Amount])"));
  expect(dax("[A] + [B] + 2")).toBe(dax("2.0 + ([B] + [A])"));
  expect(dax('AND([A] > 1, [B] = "x")')).toBe(dax('[B] = "x" && 1 < [A]'));
  expect(fx("Patch(T, Defaults(T), {A: 1, B: 2})")).toBe(fx("Patch(T,Defaults(T),{B:2,A:1})"));
  expect(fx("Set(x, 1); Back()")).toBe(fx("Set(x,1);Back();"));
  expect(fx("a And Not(b)")).toBe(fx("!b && a"));
});
test("formulas that differ stay different", () => {
  expect(dax("[A] - [B]")).not.toBe(dax("[B] - [A]"));
  expect(dax("[A] - ([B] - [C])")).not.toBe(dax("[A] - [B] - [C]"));
  expect(dax("[A] * ([B] + [C])")).not.toBe(dax("[A] * [B] + [C]"));
  expect(dax('"new"')).not.toBe(dax('"New"'));
  expect(dax("[A]")).not.toBe(dax('"A"'));
});
test.each([
  ["SUM(Sales[Amount]", 17], ["SUM(Sales[Amount])) ", 18], ["EVALUATE(1)", 0], ["1 + ", 4], ["1 + #", 4], ['"abc', 0], ["ยอด = SUM(x", 11],
])("points at the mistake in %s", (text, position) => {
  try {
    dax(text, "ยอด");
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(FormulaError);
    expect((error as FormulaError).position).toBe(position);
  }
});
test("a deeply nested formula is refused instead of crashing", () => {
  expect(() => dax("(".repeat(900))).toThrow(FormulaError);
  expect(() => dax("-".repeat(900))).toThrow(FormulaError);
});

test("set steps accept ranges and refuse unknown fields", () => {
  const step = {
    type: "set" as const,
    public_data: { prompt: "p", fields: [{ id: "n", label: "n", input: "number" }, { id: "t", label: "t", input: "text" }] },
    grading_data: { accepted: [{ n: { min: 1, max: 5 }, t: "Yes" }], solution_canvas: { n: 3, t: "yes" }, explanation: "e" },
  };
  expect(stepProblems(step)).toEqual([]);
  expect(gradeAnswer(step, { n: 5, t: " YES " })).toBe(true);
  expect(gradeAnswer(step, { n: 6, t: "yes" })).toBe(false);
  expect(() => gradeAnswer(step, { n: "3", t: "yes" })).toThrow();
  expect(() => gradeAnswer(step, { n: 3 })).toThrow();
  expect(() => gradeAnswer(step, { n: 3, t: "yes", z: 1 })).toThrow();
});
test("content with a wrong or leaked solution cannot be published", () => {
  const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
  const grading_data = { accepted: ["a"], solution_canvas: { choice: "b" }, explanation: "e" };
  expect(stepProblems({ type: "choose", public_data: { prompt: "p", options }, grading_data })).toEqual(["ทำตามเฉลยแล้วไม่ผ่าน"]);
  expect(stepProblems({
    type: "choose", public_data: { prompt: "p", options, meta: [{ accepted: "a" }] },
    grading_data: { ...grading_data, solution_canvas: { choice: "a" } },
  })).toEqual(["public_data มีเฉลยปนอยู่"]);
});

test.each([
  ["นายน์", true], ["  Nine  Nine ", true], ["น้ำใจ99", true], ["ab", false], ["a".repeat(21), false],
  ["<b>hey</b>", false], ["a\u200bbc", false], ["---", false], ["Ad-Min1", false], ["หีบสมบัติ", true],
])("nickname %s allowed: %s", (name, allowed) => {
  expect("nickname" in checkNickname(name)).toBe(allowed);
});
test("production refuses to start sign-in without a secret", () => {
  expect(() => authEnv({ NODE_ENV: "production" })).toThrow("BETTER_AUTH_SECRET");
  expect(authEnv({ NODE_ENV: "production", BETTER_AUTH_SECRET: "x", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "a.test", VERCEL_URL: "b.test" }).baseURL).toBe("https://a.test");
});
