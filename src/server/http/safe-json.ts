import { z } from "zod";

/** Finds keys that mean something to MongoDB, and nesting deep enough to be an attack. */
export function unsafeJson(value: unknown, depth = 0): string | null {
  if (depth > 20) return "ข้อมูลซ้อนกันลึกเกินไป";
  if (typeof value !== "object" || value === null) return null;
  for (const [key, inner] of Object.entries(value)) {
    if (key.startsWith("$") || key.includes(".") || key === "_bsontype" || key === "__proto__") return "มีชื่อฟิลด์ที่ใช้ไม่ได้";
    const problem = unsafeJson(inner, depth + 1);
    if (problem) return problem;
  }
  return null;
}
const safe = <T extends z.ZodType>(schema: T) =>
  schema.superRefine((value, context) => {
    const problem = unsafeJson(value);
    if (problem) context.addIssue({ code: "custom", message: problem });
  });
export const safeObject = safe(z.record(z.string(), z.unknown()));
export const safeValue = safe(z.unknown());
