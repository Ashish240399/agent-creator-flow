import { after } from "next/server";
import { z } from "zod";
import { cancelEvaluationRun, deleteEvaluationRun, getEvaluationRun } from "@/lib/server/evaluations";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { runJobs } from "@/lib/server/job-handlers";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ runId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const result = await getEvaluationRun(session.workspaceId, (await params).runId);
    if (result.run.status === "queued" || result.run.status === "running") after(async () => { await runJobs({ budgetMs: 240_000 }); });
    return Response.json(result);
  } catch (error) { return errorResponse(error); }
}

const patchSchema = z.object({ action: z.literal("cancel") });

/** { "action": "cancel" } stops the run after the rows in progress. */
export async function PATCH(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:run");
    patchSchema.parse(await request.json());
    await cancelEvaluationRun(session.workspaceId, (await params).runId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    await deleteEvaluationRun(session.workspaceId, (await params).runId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
