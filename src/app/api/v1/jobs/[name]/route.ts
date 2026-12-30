import { timingSafeEqual } from "node:crypto";
import { ApiError, notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { JOBS } from "@/server/jobs/jobs";

export const maxDuration = 60;

/** Called by the scheduler with `Authorization: Bearer <CRON_SECRET>`. Closed while the secret is not set. */
export const GET = route({ access: "public" }, async ({ data, request, url, now }) => {
  const expected = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  if (!process.env.CRON_SECRET || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new ApiError(401, "unauthenticated", "ไม่มีสิทธิ์");
  }
  const name = url.pathname.split("/").at(-1)!;
  if (!Object.hasOwn(JOBS, name)) throw notFound("งานนี้");
  const report = await JOBS[name as keyof typeof JOBS](data, now);
  // A scheduler only notices a failure by the status.
  return Response.json(report, { status: "failed" in report && report.failed ? 500 : 200 });
});
