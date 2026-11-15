import { timingSafeEqual } from "node:crypto";
import { runJobs } from "@/lib/server/job-handlers";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The queue worker for Vercel Cron (see vercel.json), and for anyone holding CRON_SECRET. Works through due jobs,
 * including ones whose worker was cut off, for up to four minutes.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ message: "Unauthorized" }, { status: 401 });
  return Response.json(await runJobs({ budgetMs: 240_000 }));
}
