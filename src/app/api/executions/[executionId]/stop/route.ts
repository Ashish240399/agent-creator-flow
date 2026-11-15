import { errorJson, errorResponse } from "@/lib/server/errors";
import { stopExecution } from "@/lib/server/executions";
import { abortLocalRuns } from "@/lib/server/flow-runner";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ executionId: string }> };

/** Ends a run waiting for approval, or asks a running one to stop. */
export async function POST(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:run");
    const { executionId } = await params;
    const result = await stopExecution(session.workspaceId, executionId);
    if (result.state === "STOPPING") abortLocalRuns([executionId]);
    return Response.json(result);
  } catch (error) { return errorResponse(error); }
}
