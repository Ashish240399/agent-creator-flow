import { duplicateFlow } from "@/lib/server/flows";
import { errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ flowId: string }> };

/** Copies a flow in the caller's workspace. The copy starts private, with no API key. */
export async function POST(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    const { flowId } = await params;
    return Response.json({ flow: await duplicateFlow(session.workspaceId, flowId) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
