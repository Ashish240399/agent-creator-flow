import { getConversation } from "@/lib/server/chat-messages";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getFlow } from "@/lib/server/flows";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ flowId: string; chatId: string }> };

/** One conversation's messages, oldest first, with ratings. */
export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { flowId, chatId } = await params;
    if (!await getFlow(session.workspaceId, flowId)) return errorJson(404, "Flow not found");
    const messages = await getConversation(session.workspaceId, flowId, chatId);
    if (!messages.length) return errorJson(404, "Conversation not found");
    return Response.json({ chatId, messages }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
