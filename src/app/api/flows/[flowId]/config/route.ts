import { errorJson, errorResponse } from "@/lib/server/errors";
import { getFlowConfig, updateFlowConfig } from "@/lib/server/flows";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ flowId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ config: await getFlowConfig(session.workspaceId, (await params).flowId) });
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    return Response.json({ config: await updateFlowConfig(session.workspaceId, (await params).flowId, await request.json()) });
  } catch (error) { return errorResponse(error); }
}
