import { CONVERSATIONS_PAGE_SIZE, readConversationFilters, readPage } from "@/lib/agentflow/conversations";
import { deleteConversations, listConversations } from "@/lib/server/chat-messages";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getFlow } from "@/lib/server/flows";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ flowId: string }> };

/** Conversations for one of the caller's flows. Query: chatType, feedback, from, to (yyyy-mm-dd), page. */
export async function GET(request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { flowId } = await params;
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return errorJson(404, "Flow not found");
    const query = new URL(request.url).searchParams;
    const result = await listConversations(session.workspaceId, flowId, readConversationFilters(query), readPage(query));
    return Response.json({ flow: { id: flow.id, name: flow.name, kind: flow.kind ?? "agentflow" }, pageSize: CONVERSATIONS_PAGE_SIZE, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Deletes one conversation (?chatId=...) or, without chatId, every conversation of the flow. */
export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    const { flowId } = await params;
    if (!await getFlow(session.workspaceId, flowId)) return errorJson(404, "Flow not found");
    const chatId = new URL(request.url).searchParams.get("chatId")?.trim() || undefined;
    if (chatId && chatId.length > 160) return errorJson(400, "Invalid chatId");
    return Response.json({ deleted: await deleteConversations(session.workspaceId, flowId, chatId) });
  } catch (error) {
    return errorResponse(error);
  }
}
