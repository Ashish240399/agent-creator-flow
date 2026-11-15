import { deleteFlow, flowInputSchema, getFlow, patchFlow, updateFlow } from "@/lib/server/flows";
import { errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ flowId: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    const { flowId } = await params;
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return Response.json({ error: "Flow not found" }, { status: 404 });
    return Response.json({ flow });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    const { flowId } = await params;
    const input = flowInputSchema.parse(await request.json());
    return Response.json({ flow: await updateFlow(session.workspaceId, flowId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Renames a flow or changes its categories without touching its graph (used by the Flows list). */
export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    const { flowId } = await params;
    return Response.json({ flow: await patchFlow(session.workspaceId, flowId, await request.json()) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    const { flowId } = await params;
    await deleteFlow(session.workspaceId, flowId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
