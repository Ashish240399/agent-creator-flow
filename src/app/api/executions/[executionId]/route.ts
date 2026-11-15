import { errorJson, errorResponse } from "@/lib/server/errors";
import { deleteExecutions, getExecution } from "@/lib/server/executions";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ executionId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ execution: await getExecution(session.workspaceId, (await params).executionId) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    const deleted = await deleteExecutions(session.workspaceId, [(await params).executionId]);
    if (!deleted) return errorJson(404, "Execution not found");
    return Response.json({ deleted });
  } catch (error) { return errorResponse(error); }
}
