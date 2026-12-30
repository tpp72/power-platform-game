import type { ApiErrorBody, ApiErrorCode } from "./api-types.ts";

/** An answer other than 2xx. `code` says what to do; `message` is Thai text that may be shown to the player. */
export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode | "offline", message: string, readonly details?: unknown) {
    super(message);
  }
}

/** Calls `/api/v1/<path>` from the browser: `await api<Me>("GET", "me")`. */
export async function api<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1/${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw new ApiFailure(0, "offline", "เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่");
  });
  const json: unknown = await response.json().catch(() => null);
  if (response.ok) return json as T;
  // Better Auth, under `auth/`, answers with { code, message } instead of { error }.
  const error = (json as ApiErrorBody | null)?.error ?? (json as { message?: string } | null);
  const code = error && "code" in error ? (error.code as ApiErrorCode) : "server_error";
  throw new ApiFailure(response.status, code, error?.message ?? "ระบบขัดข้อง ลองใหม่อีกครั้ง", error && "details" in error ? error.details : undefined);
}
