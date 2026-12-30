import "server-only";
import { z } from "zod";
import type { Answer } from "../../shared/api-types.ts";
import type { MissionStep, StepType } from "../data/rows.ts";
import { FormulaError, formulaKey } from "./formula.ts";

const key = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const label = z.string().min(1).max(500);
const prompt = z.string().min(1).max(2000);
const slots = z.array(z.looseObject({ id: key })).min(1).max(20);
const components = z.array(z.looseObject({ id: key, kind: z.string().min(1).max(60) })).min(1).max(30);
const canvas = z.record(key, z.union([z.string().max(1000), z.number()]));
const mapping = z.record(key, key);
const range = z.strictObject({ min: z.number(), max: z.number() }).refine((r) => r.min <= r.max);

const publicData = {
  place: z.looseObject({ prompt, slots, components }),
  fix: z.looseObject({ prompt, slots, components, initial: mapping }),
  set: z.looseObject({
    prompt,
    fields: z.array(z.looseObject({
      id: key, label, input: z.enum(["choice", "number", "text"]), options: z.array(z.looseObject({ id: key, label })).optional(),
    })).min(1).max(20),
  }),
  formula: z.looseObject({
    prompt, language: z.enum(["dax", "powerfx"]), functions: z.array(z.string()).min(1),
    name: z.string().optional(), pieces: z.array(z.string()).optional(),
  }),
  choose: z.looseObject({ prompt, options: z.array(z.looseObject({ id: key, label })).min(2).max(10) }),
} satisfies Record<StepType, z.ZodType>;

const after = { solution_canvas: canvas, explanation: z.string().min(1).max(4000) };
const gradingData = {
  place: z.strictObject({ accepted: z.array(mapping).min(1), ...after }),
  fix: z.strictObject({ accepted: z.array(mapping).min(1), ...after }),
  set: z.strictObject({ accepted: z.array(z.record(key, z.union([z.string(), z.number(), range]))).min(1), ...after }),
  formula: z.strictObject({ accepted: z.array(z.string()).min(1), ...after }),
  choose: z.strictObject({ accepted: z.array(key).min(1), ...after }),
} satisfies Record<StepType, z.ZodType>;

type Public<T extends StepType> = z.infer<(typeof publicData)[T]>;
type Grading<T extends StepType> = z.infer<(typeof gradingData)[T]>;
type StepContent = Pick<MissionStep, "type" | "public_data" | "grading_data">;

/** The answer does not fit the step. It is refused with 422 and does not count. */
export class AnswerError extends Error {
  constructor(message: string, readonly field: string, readonly position?: number) { super(message); }
}

const sameText = (a: unknown, b: unknown) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

function requireKeys(answer: Answer, ids: string[]): void {
  const extra = Object.keys(answer).find((id) => !ids.includes(id));
  if (extra !== undefined) throw new AnswerError(`ขั้นนี้ไม่มีช่อง ${extra.slice(0, 60)}`, extra.slice(0, 60));
  const missing = ids.find((id) => !Object.hasOwn(answer, id));
  if (missing !== undefined) throw new AnswerError("ยังใส่ไม่ครบทุกช่อง", missing);
}

/** Decides whether an answer is right. Throws AnswerError when its shape does not fit the step. */
export function gradeAnswer(step: StepContent, answer: Answer): boolean {
  switch (step.type) {
    // `fix` compares arrangements until sim-core exists; then it should run the canvas on test data instead.
    case "place": case "fix": {
      const { slots, components } = step.public_data as Public<"place">;
      requireKeys(answer, slots.map((slot) => slot.id));
      const known = new Set(components.map((component) => component.id));
      for (const [slot, component] of Object.entries(answer)) {
        if (typeof component !== "string" || !known.has(component)) throw new AnswerError("ไม่มีองค์ประกอบนี้ในขั้น", slot);
      }
      return (step.grading_data as Grading<"place">).accepted.some((accepted) =>
        slots.every(({ id }) => accepted[id] === answer[id]));
    }
    case "set": {
      const { fields } = step.public_data as Public<"set">;
      requireKeys(answer, fields.map((field) => field.id));
      for (const field of fields) {
        const value = answer[field.id];
        if (field.input === "number" && typeof value !== "number") throw new AnswerError("ช่องนี้ต้องเป็นตัวเลข", field.id);
        if (field.input === "choice" && !field.options?.some((option) => option.id === value)) {
          throw new AnswerError("ไม่มีตัวเลือกนี้", field.id);
        }
      }
      return (step.grading_data as Grading<"set">).accepted.some((accepted) =>
        fields.every(({ id }) => {
          const want = accepted[id];
          const value = answer[id];
          if (want === undefined) return true; // a field the author does not judge
          if (typeof want === "object") return typeof value === "number" && value >= want.min && value <= want.max;
          return typeof want === "number" ? value === want : sameText(value, want);
        }));
    }
    case "formula": {
      requireKeys(answer, ["formula"]);
      const rules = step.public_data as Public<"formula">;
      let given: string;
      try {
        given = formulaKey(String(answer.formula), rules);
      } catch (error) {
        if (error instanceof FormulaError) throw new AnswerError(error.message, "formula", error.position);
        throw error;
      }
      return (step.grading_data as Grading<"formula">).accepted.some((accepted) => formulaKey(accepted, rules) === given);
    }
    case "choose": {
      requireKeys(answer, ["choice"]);
      if (!(step.public_data as Public<"choose">).options.some((option) => option.id === answer.choice)) {
        throw new AnswerError("ไม่มีตัวเลือกนี้", "choice");
      }
      return (step.grading_data as Grading<"choose">).accepted.includes(String(answer.choice));
    }
  }
}

const SECRET_KEYS = ["grading_data", "accepted", "solution_canvas", "explanation"];
function hasSecretKey(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([name, inner]) => SECRET_KEYS.includes(name) || hasSecretKey(inner));
}

/** Problems that must be fixed before a step may be published. Empty when the step is sound. */
export function stepProblems(step: StepContent): string[] {
  const parts = [publicData[step.type].safeParse(step.public_data), gradingData[step.type].safeParse(step.grading_data)];
  const shape = parts.flatMap((part) => part.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? []);
  if (hasSecretKey(step.public_data)) shape.push("public_data มีเฉลยปนอยู่");
  if (shape.length) return shape;
  try {
    if (step.type === "formula") {
      const { accepted } = step.grading_data as Grading<"formula">;
      for (const formula of accepted) formulaKey(formula, step.public_data as Public<"formula">);
    }
    const solution = step.grading_data.solution_canvas as Answer;
    return gradeAnswer(step, solution) ? [] : ["ทำตามเฉลยแล้วไม่ผ่าน"];
  } catch (error) {
    if (error instanceof AnswerError || error instanceof FormulaError) return [`เฉลย: ${error.message}`];
    throw error;
  }
}

/** Problems with a whole mission: Requirement 3.3, 4.2 and 4.3. */
export function missionProblems(steps: MissionStep[], stepCount: number): string[] {
  const problems = steps.flatMap((step) => stepProblems(step).map((problem) => `ขั้น ${step.step_no}: ${problem}`));
  if (steps.length !== stepCount) problems.push(`ต้องมี ${stepCount} ขั้น แต่มี ${steps.length}`);
  if (steps.some((step, i) => step.step_no !== i + 1)) problems.push("เลขขั้นต้องเรียงจาก 1");
  if (steps.filter((step) => step.type === "choose").length > 2) problems.push("แบบเลือกคำตอบใช้ได้ไม่เกิน 2 ขั้น");
  if (steps.filter((step) => step.type === "place" || step.type === "fix").length * 2 < steps.length) {
    problems.push("อย่างน้อยครึ่งหนึ่งต้องเป็นแบบลากวาง");
  }
  return problems;
}
