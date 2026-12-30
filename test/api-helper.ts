/// <reference types="vite/client" />
import { randomBytes } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { ObjectId, type Db } from "mongodb";
import { expect, vi } from "vitest";
import { getAppDb } from "../src/db/app.ts";
import { setupDatabase } from "../src/db/setup.ts";
import { seedDatabase } from "../src/seed/seed.ts";
import type { AttemptResultView, AttemptView, GameMap, Me, OpenStep, SubmitResult } from "../src/shared/api-types.ts";

vi.mock("next/server", () => ({ connection: async () => {} }));

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const modules = import.meta.glob<Record<string, Handler>>("../src/app/api/v1/**/route.ts");
const routes = Object.entries(modules).map(([file, load]) => {
  const names: string[] = [];
  const path = file.replace("../src/app/api/v1/", "").replace("/route.ts", "")
    .replace(/\[\.\.\.(\w+)\]/g, (_, name: string) => (names.push(name), "(.+)"))
    .replace(/\[(\w+)\]/g, (_, name: string) => (names.push(name), "([^/]+)"));
  return { pattern: new RegExp(`^${path}$`), names, load };
}).sort((a, b) => a.names.length - b.names.length); // fixed paths win, as in Next.js

const ORIGIN = "http://localhost:3000";

export async function startServer() {
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: "8.0.4" } });
  for (const [name, value] of Object.entries({
    MONGODB_URI: server.getUri(), MONGODB_DB: "test", MONGODB_PURGE_URI: "", BETTER_AUTH_URL: ORIGIN,
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-000", REWARD_CODE_KEY: randomBytes(32).toString("base64"), CRON_SECRET: "cron",
  })) vi.stubEnv(name, value);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
  vi.spyOn(console, "info").mockImplementation(() => {}); // emails printed instead of sent
  const db = await getAppDb();
  await setupDatabase(db);
  expect(await seedDatabase(db)).toBeGreaterThan(100);
  const stop = async () => {
    vi.useRealTimers();
    await db.client.close();
    await server.stop();
    vi.unstubAllEnvs();
  };
  return { db, stop };
}
export const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

export interface Reply<T> { status: number; body: T; error?: { code: string; details?: Record<string, unknown> }; response: Response }

/** Calls the route handlers the way a browser would: same origin, with its own cookies. */
export class Browser {
  readonly cookies = new Map<string, string>();
  constructor(private readonly ip = randomBytes(4).join(".")) {}

  async call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const url = new URL(`${ORIGIN}/api/v1/${path}`);
    const target = url.pathname.replace("/api/v1/", "");
    const found = routes.find((route) => route.pattern.test(target));
    const handler = (await found?.load())?.[method];
    if (!found || !handler) throw new Error(`no route: ${method} ${path}`);
    const values = found.pattern.exec(target)!.slice(1);
    const response = await handler(
      new Request(url, {
        method,
        headers: {
          origin: ORIGIN, "x-real-ip": this.ip, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers,
        },
        ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      }),
      { params: Promise.resolve(Object.fromEntries(found.names.map((name, i) => [name, values[i]!]))) },
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      if (value && !/max-age=0/i.test(cookie)) this.cookies.set(name!, value);
      else this.cookies.delete(name!);
    }
    const text = await response.text();
    const json = response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null;
    return { status: response.status, body: json as T, error: json?.error, response };
  }
  async ok<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> {
    const reply = await this.call<T>(method, path, body);
    expect(reply.status, `${method} ${path}: ${JSON.stringify(reply.error)}`).toBe(200);
    return reply.body;
  }
}

export async function guest(): Promise<Browser> {
  const browser = new Browser();
  await browser.ok<Me>("POST", "guest");
  return browser;
}

let accounts = 0;
export const credentials = () => ({ email: `p${++accounts}-${randomBytes(4).toString("hex")}@example.test`, password: "correct horse 9" });

/** A verified member who accepted the terms. */
export async function member(db: Db, browser = new Browser()): Promise<{ browser: Browser; me: Me; id: ObjectId; login: ReturnType<typeof credentials> }> {
  const login = credentials();
  await browser.ok("POST", "auth/sign-up/email", { ...login, name: "ชื่อจริง" });
  await db.collection("user").updateOne({ email: login.email }, { $set: { emailVerified: true } });
  const config = await browser.ok<{ terms_version: string }>("GET", "config");
  const me = await browser.ok<Me>("POST", "me/consents", { terms_version: config.terms_version });
  return { browser, me, id: new ObjectId(me.id), login };
}

export async function stageId(browser: Browser, order = 1, world = "power-bi"): Promise<string> {
  const map = await browser.ok<GameMap>("GET", "map");
  return map.worlds.find((w) => w.code === world)!.stages.find((s) => s.order_no === order)!.id;
}
export async function skipRun(browser: Browser, stage: string): Promise<void> {
  const run = await browser.ok<{ id: string }>("POST", `stages/${stage}/runs`);
  await browser.ok("POST", `runs/${run.id}/finish`, { reason: "skipped" });
}

/** The tests may look up the solution; players may not. */
export async function solution(db: Db, attemptId: string, stepNo: number): Promise<Record<string, string>> {
  const attempt = await db.collection("attempt").findOne({ _id: new ObjectId(attemptId) });
  const version = await db.collection("mission_version").findOne({ _id: attempt!.mission_version_id });
  return version!.steps[stepNo - 1].grading_data.solution_canvas;
}

/** Plays a whole round: `right` steps correct, then the rest given up. Moves the clock past the rate limit. */
export async function playRound(db: Db, browser: Browser, stage: string, right: number): Promise<AttemptResultView> {
  const attempt = await browser.ok<AttemptView>("POST", `stages/${stage}/attempts`);
  for (let n = 1; n <= attempt.total_steps; n++) {
    wait(5_000);
    await browser.ok<OpenStep>("POST", `attempts/${attempt.id}/steps/${n}/open`);
    const answer = n <= right ? await solution(db, attempt.id, n) : null;
    const { result } = await browser.ok<SubmitResult>("POST", `attempts/${attempt.id}/steps/${n}/submit`, { answer });
    expect(result.is_correct).toBe(n <= right);
  }
  return browser.ok<AttemptResultView>("POST", `attempts/${attempt.id}/finish`);
}
