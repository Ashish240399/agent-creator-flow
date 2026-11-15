import { deleteVariable, updateVariable, variableUpdateSchema } from "@/lib/server/workspace-resources";
import { errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ variableId: string }> };

export async function PUT(request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "resources:write");
    const { variableId } = await params;
    const input = variableUpdateSchema.parse(await request.json());
    return Response.json({ variable: await updateVariable(session.workspaceId, variableId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "resources:write");
    const { variableId } = await params;
    await deleteVariable(session.workspaceId, variableId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
