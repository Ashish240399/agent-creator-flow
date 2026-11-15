import { after } from "next/server";
import { createEvaluationRun, hasActiveRuns, listEvaluationRuns } from "@/lib/server/evaluations";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { runJobs } from "@/lib/server/job-handlers";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;

const kickWorker = () => after(async () => { await runJobs({ budgetMs: 240_000 }); });

export async function GET(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const flowId = new URL(request.url).searchParams.get("flowId") ?? undefined;
    // While the page waits on a run, its polls keep a worker going, so runs finish even without cron.
    if (await hasActiveRuns(session.workspaceId)) kickWorker();
    return Response.json({ runs: await listEvaluationRuns(session.workspaceId, { flowId }) });
  } catch (error) { return errorResponse(error); }
}

/** Starts a run of a flow over a dataset. It runs in the background; poll GET /api/evaluations/runs/<id>. */
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:run");
    const run = await createEvaluationRun(session.workspaceId, { userId: session.userId }, await request.json());
    kickWorker();
    return Response.json({ run }, { status: 202 });
  } catch (error) { return errorResponse(error); }
}
