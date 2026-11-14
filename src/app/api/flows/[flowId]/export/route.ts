import { buildFlowExport, flowExportFileName } from "@/lib/agentflow/flow-transfer";
import { getFlow } from "@/lib/server/flows";
import { errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ flowId: string }> };

/** Downloads a flow as JSON, without credential references or deployment settings. */
export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    const { flowId } = await params;
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return Response.json({ error: "Flow not found" }, { status: 404 });
    const fileName = flowExportFileName(flow.name);
    return new Response(JSON.stringify(buildFlowExport(flow), null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
