import { errorJson, errorResponse } from "@/lib/server/errors";
import { authorizeFlowRequest, FlowAccessError, preflightResponse, withHeaders } from "@/lib/server/flow-access";
import { predictionRequestSchema, prepareFlowRun, safeErrorMessage, statusFromError } from "@/lib/server/flow-runner";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";
// Room for uploads: 8 MB of files is about 10.7 MB once base64 encoded.
const maxRequestBytes = 12_000_000;

/** Reads the body, stopping as soon as it is larger than the limit, even without a Content-Length. */
async function readLimitedText(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

type RouteContext = { params: Promise<{ flowId: string }> };

function eventStream(run: (emit: (event: string, data: unknown) => void) => Promise<void>, extraHeaders: Record<string, string> = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // The client disconnected while the flow was running.
        }
      };
      void run(emit).finally(() => {
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...extraHeaders,
    },
  });
}

export async function OPTIONS(request: Request, { params }: RouteContext) {
  try {
    return await preflightResponse(request, (await params).flowId);
  } catch {
    return new Response(null, { status: 403 });
  }
}

/**
 * Runs a flow. Send `question` to start, or `humanInput` with the same `chatId` to answer a run that paused
 * for human input. A paused run's response carries `action`.
 */
export async function POST(request: Request, { params }: RouteContext) {
  let corsHeaders: Record<string, string> = {};
  try {
    const { flowId } = await params;
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > maxRequestBytes) return errorJson(413, "Request body is too large");
    const rawBody = await readLimitedText(request, maxRequestBytes);
    if (rawBody === null) return errorJson(413, "Request body is too large");
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return errorJson(400, "Request body must be valid JSON");
    }
    const access = await authorizeFlowRequest(request, flowId, { rateLimit: true });
    corsHeaders = access.corsHeaders;
    const input = predictionRequestSchema.parse(body);
    const prepared = await prepareFlowRun(access, input, request.signal);
    const ids = { chatId: prepared.chatId, sessionId: prepared.sessionId, executionId: prepared.executionId };

    if (input.streaming) {
      return eventStream(async (emit) => {
        emit("start", { flowId, ...ids });
        try {
          const result = await prepared.run({
            onToken: (token) => emit("token", { token }),
            onEvent: (event) => emit("agentFlowEvent", event),
          });
          emit("metadata", { ...ids, chatMessageId: result.chatMessageId, question: result.question });
          if (result.sourceDocuments.length) emit("sourceDocuments", result.sourceDocuments);
          if (result.usedTools.length) emit("usedTools", result.usedTools);
          if (result.action) emit("action", result.action);
          if (result.followUpPrompts?.length) emit("followUpPrompts", result.followUpPrompts);
          emit("agentFlowExecutedData", result.executed);
          emit("end", { text: result.text, ...ids, ...(result.action ? { action: result.action } : {}) });
        } catch (error) {
          const status = statusFromError(error);
          emit(status === "STOPPED" ? "abort" : "error", { message: safeErrorMessage(error), status });
          emit("end", ids);
        }
      }, corsHeaders);
    }

    const result = await prepared.run();
    return Response.json({
      text: result.text,
      question: result.question,
      chatId: result.chatId,
      chatMessageId: result.chatMessageId,
      sessionId: result.sessionId,
      memoryType: "Buffer Window",
      executionId: result.executionId,
      agentFlowExecutedData: result.executed,
      sourceDocuments: result.sourceDocuments,
      usedTools: result.usedTools,
      ...(result.action ? { action: result.action } : {}),
      ...(result.followUpPrompts?.length ? { followUpPrompts: result.followUpPrompts } : {}),
    }, { headers: corsHeaders });
  } catch (error) {
    if (error instanceof FlowAccessError) return withHeaders(errorResponse(error), error.headers);
    return withHeaders(errorResponse(error), corsHeaders);
  }
}
