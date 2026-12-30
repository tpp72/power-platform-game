import { ObjectId } from "mongodb";
import type { ApiErrorCode } from "../../shared/api-types.ts";

/** An answer the player should see. Anything else that is thrown becomes a plain 500. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new ApiError(404, "not_found", `ไม่พบ${what}`);
export const conflict = (code: ApiErrorCode, message: string, details?: unknown) => new ApiError(409, code, message, details);
export const forbidden = (code: ApiErrorCode, message: string, details?: unknown) => new ApiError(403, code, message, details);
export const invalid = (message: string, details?: unknown) => new ApiError(422, "invalid_input", message, details);

export function parseHexId(value: string | undefined): ObjectId {
  if (!value || !/^[0-9a-f]{24}$/i.test(value)) throw notFound("ข้อมูลนี้");
  return new ObjectId(value);
}
