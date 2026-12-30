import "server-only";
import { createHash } from "node:crypto";
import type { ObjectId } from "mongodb";
import { connection } from "next/server";
import type { z } from "zod";
import { findPlayer, requirePlayer, type Access, type Player } from "../auth/player.ts";
import { openData, type Data } from "../data/table.ts";
import { ApiError, forbidden, invalid, notFound, parseHexId } from "./errors.ts";
import { countCall, type Limit } from "./rate-limit.ts";

const MAX_BODY_BYTES = 100 * 1024;

export interface Context<B, P> {
  request: Request; url: URL; data: Data; player: P; body: B;
  /** When the server received the request. Deadlines are judged against this. */
  now: Date;
  id(name?: string): ObjectId;
  param(name: string): string;
  stepNo(): number;
}
interface Options<B, A extends Access> { access: A; limit?: Limit; body?: z.ZodType<B>; maxBody?: number }
type PlayerFor<A extends Access> = A extends "public" ? null : A extends "optional" ? Player | null : Player;

/** Wraps a route handler with origin, session, consent, rate limit and body checks, and one error format. */
export function route<A extends Access, B = undefined>(
  options: Options<B, A>,
  handler: (context: Context<B, PlayerFor<A>>) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<Record<string, string>> }): Promise<Response> => {
    const now = new Date();
    try {
      await connection();
      checkOrigin(request);
      const data = await openData();
      const params = await context.params;
      const { access, limit } = options;
      if (limit?.by === "ip") await countCall(data, limit, ipKey(request), now);
      const player =
        access === "public" ? null
        : access === "optional" ? await findPlayer(data, request.headers)
        : await requirePlayer(data, request.headers, access);
      if (limit?.by === "player") await countCall(data, limit, player!.id.toHexString(), now);
      const body = options.body ? await readBody(request, options.body, options.maxBody ?? MAX_BODY_BYTES) : (undefined as B);

      const result = await handler({
        request, url: new URL(request.url), data, player: player as PlayerFor<A>, body, now,
        id: (name = "id") => parseHexId(params[name]),
        param: (name) => params[name] ?? "",
        stepNo: () => {
          if (!/^\d{1,2}$/.test(params.n ?? "")) throw notFound("ขั้นนี้");
          return Number(params.n);
        },
      });
      const response = result instanceof Response
        ? result : Response.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
      for (const cookie of player?.cookies ?? []) response.headers.append("Set-Cookie", cookie);
      return response;
    } catch (error) {
      return errorResponse(error, request);
    }
  };
}

export function errorResponse(error: unknown, request: Request): Response {
  const known = error instanceof ApiError ? error : null;
  if (!known) {
    // Messages from the driver can hold host names or player input, so only the type and code are logged.
    const { name, code } = (error ?? {}) as { name?: string; code?: unknown };
    const where = error instanceof Error ? error.stack?.split("\n").find((line) => line.trim().startsWith("at ")) : "";
    console.error(`api: ${request.method} ${new URL(request.url).pathname}`, name, code ?? "", where?.trim() ?? "");
  }
  const { status, code, message, details, headers } =
    known ?? new ApiError(500, "server_error", "ระบบขัดข้อง ลองใหม่อีกครั้ง");
  return Response.json(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

/** Refuses writes that another site triggered in the player's browser. */
function checkOrigin(request: Request): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const foreign = origin ? !URL.canParse(origin) || new URL(origin).host !== host : site !== null && site !== "same-origin";
  if (foreign) throw forbidden("bad_origin", "คำขอนี้ไม่ได้มาจากหน้าเกม");
}

async function readBody<B>(request: Request, schema: z.ZodType<B>, maxBytes: number): Promise<B> {
  const text = await request.text();
  if (Buffer.byteLength(text) > maxBytes) throw invalid("ข้อมูลที่ส่งมาใหญ่เกินไป");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalid("ข้อมูลที่ส่งมาไม่ใช่ JSON");
  }
  return parseWith(schema, json);
}

/** Checks a value against a schema and answers 422 with the fields that are wrong. */
export function parseWith<B>(schema: z.ZodType<B>, json: unknown): B {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw invalid("ข้อมูลที่ส่งมาผิดรูปแบบ", {
      fields: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  return parsed.data;
}

/** IP addresses are personal data, so counters keep only a hash. */
function ipKey(request: Request): string {
  const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  return createHash("sha256").update(`${process.env.BETTER_AUTH_SECRET ?? ""}:${ip}`).digest("hex").slice(0, 32);
}
