import { flowExportFileName } from "@/lib/agentflow/flow-transfer";
import { exportConversations } from "@/lib/server/chat-messages";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getFlow } from "@/lib/server/flows";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ flowId: string }> };

/** Downloads every conversation of a flow as JSON. */
export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { flowId } = await params;
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return errorJson(404, "Flow not found");
    const { conversations, truncated } = await exportConversations(session.workspaceId, flowId);
    const body = { format: "agent-creator-conversations", version: 1, exportedAt: new Date().toISOString(), flow: { id: flow.id, name: flow.name }, truncated, conversations };
    const fileName = flowExportFileName(`${flow.name} conversations`);
    return new Response(JSON.stringify(body, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
