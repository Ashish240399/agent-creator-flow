import { errorResponse } from "@/lib/server/errors";
import { requestAbort } from "@/lib/server/executions";
import { authorizeFlowRequest, FlowAccessError, preflightResponse, withHeaders } from "@/lib/server/flow-access";
import { abortLocalRuns } from "@/lib/server/flow-runner";

export const runtime = "nodejs";
type Context = { params: Promise<{ flowId: string; chatId: string }> };

export async function OPTIONS(request: Request, { params }: Context) {
  try { return await preflightResponse(request, (await params).flowId); } catch { return new Response(null, { status: 403 }); }
}

/**
 * Stops a chat's running flow and ends any run waiting for human input. Uses the same access rules as the
 * prediction endpoint. A run on another server instance stops within a couple of seconds.
 */
export async function PUT(request: Request, { params }: Context) {
  let corsHeaders: Record<string, string> = {};
  try {
    const { flowId, chatId } = await params;
    const access = await authorizeFlowRequest(request, flowId);
    corsHeaders = access.corsHeaders;
    const result = await requestAbort(access.workspaceId, flowId, chatId.slice(0, 160));
    abortLocalRuns(result.running);
    return Response.json({ status: "aborted", running: result.running.length, waiting: result.waiting }, { headers: corsHeaders });
  } catch (error) {
    if (error instanceof FlowAccessError) return withHeaders(errorResponse(error), error.headers);
    return withHeaders(errorResponse(error), corsHeaders);
  }
}
