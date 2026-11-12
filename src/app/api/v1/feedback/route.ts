import { AppError, errorResponse } from "@/lib/server/errors";
import { feedbackInputSchema, saveFeedback } from "@/lib/server/feedback";
import { authorizeFlowRequest, FlowAccessError, preflightResponse, withHeaders } from "@/lib/server/flow-access";

export const runtime = "nodejs";

export async function OPTIONS(request: Request) {
  const flowId = new URL(request.url).searchParams.get("flowId") ?? "";
  try { return await preflightResponse(request, flowId); } catch { return new Response(null, { status: 403 }); }
}

/** Thumbs up or down on an assistant message. Uses the same access rules as the prediction endpoint. */
export async function POST(request: Request) {
  let corsHeaders: Record<string, string> = {};
  try {
    const input = feedbackInputSchema.parse(await request.json());
    const access = await authorizeFlowRequest(request, input.chatflowid);
    corsHeaders = access.corsHeaders;
    if (!access.internal && !access.config.chatFeedback) throw new AppError("Feedback is turned off for this flow", 403);
    return Response.json({ feedback: await saveFeedback(access.workspaceId, input) }, { headers: corsHeaders });
  } catch (error) {
    if (error instanceof FlowAccessError) return withHeaders(errorResponse(error), error.headers);
    return withHeaders(errorResponse(error), corsHeaders);
  }
}
