import { parseChatMessageQuery, QueryError } from "@/lib/agentflow/chat-message-query";
import { deleteChatMessages, listChatMessages } from "@/lib/server/chat-messages";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { authorizeFlowOwnerRequest } from "@/lib/server/flow-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ flowId: string }> };

function query(request: Request) {
  return parseChatMessageQuery(new URL(request.url).searchParams);
}

/**
 * Lists a flow's chat messages, newest first by default. Filters: chatId, sessionId, chatType, feedbackType,
 * startDate, endDate; also order (ASC or DESC) and limit (up to 1000). Needs the flow's API key, or your session.
 */
export async function GET(request: Request, { params }: Context) {
  try {
    const { flowId } = await params;
    const filters = query(request);
    const { workspaceId } = await authorizeFlowOwnerRequest(request, flowId);
    return Response.json(await listChatMessages(workspaceId, flowId, filters), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof QueryError) return errorJson(400, error.message);
    return errorResponse(error);
  }
}

/** Deletes the messages that match the same filters, with their ratings. With no filters, every message of the flow. */
export async function DELETE(request: Request, { params }: Context) {
  try {
    const { flowId } = await params;
    const filters = query(request);
    const { workspaceId } = await authorizeFlowOwnerRequest(request, flowId, "flows:write");
    const deleted = await deleteChatMessages(workspaceId, flowId, filters);
    return Response.json({ deleted });
  } catch (error) {
    if (error instanceof QueryError) return errorJson(400, error.message);
    return errorResponse(error);
  }
}
