import { randomUUID } from "node:crypto";
import { z } from "zod";
import { runAgentflow, type ChatHistoryItem } from "@/lib/agentflow/engine";
import { AppError, errorResponse } from "@/lib/server/errors";
import { getFlow } from "@/lib/server/flows";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";
const maxRequestBytes = 1_000_000;

const requestSchema = z.object({
  question: z.string().trim().min(1).max(20_000),
  streaming: z.boolean().optional().default(false),
  chatId: z.string().max(160).optional(),
  overrideConfig: z.object({ sessionId: z.string().max(160).optional() }).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(20_000),
      }),
    )
    .max(50)
    .optional()
    .default([]),
});

type RouteContext = { params: Promise<{ flowId: string }> };

function safeErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  return "The flow could not be completed";
}

function encodeEvent(encoder: TextEncoder, event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function eventStream(run: (emit: (event: string, data: unknown) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: string, data: unknown) => {
        try {
          controller.enqueue(encodeEvent(encoder, event, data));
        } catch {
          // The client disconnected while the flow was running.
        }
      };

      void run(emit).finally(() => {
        try {
          controller.close();
        } catch {
          // The client disconnected while the flow was running.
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
    },
  });
}

export async function POST(request: Request, { params }: RouteContext) {
  try {
    const { flowId } = await params;
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > maxRequestBytes) {
      return Response.json({ error: "Request body is too large" }, { status: 413 });
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > maxRequestBytes) {
      return Response.json({ error: "Request body is too large" }, { status: 413 });
    }
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: "Request body must be valid JSON" }, { status: 400 });
    }
    const input = requestSchema.parse(body);
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return Response.json({ error: "Flow not found" }, { status: 404 });

    const chatId = input.chatId || randomUUID();
    const sessionId = input.overrideConfig?.sessionId || chatId;
    const history = input.history as ChatHistoryItem[];

    if (input.streaming) {
      return eventStream(async (emit) => {
        emit("start", { flowId, chatId, sessionId });
        try {
          const result = await runAgentflow({
            flowId,
            flowData: flow.flowData,
            question: input.question,
            history,
            onToken: (token) => emit("token", { token }),
            onEvent: (event) => emit("agentFlowEvent", event),
          });
          emit("metadata", { flowId, chatId, sessionId, question: input.question });
          emit("agentFlowExecutedData", result.executed);
          emit("end", { text: result.text, chatId, sessionId });
        } catch (error) {
          emit("error", { message: safeErrorMessage(error) });
          emit("end", { chatId, sessionId });
        }
      });
    }

    const result = await runAgentflow({
      flowId,
      flowData: flow.flowData,
      question: input.question,
      history,
    });
    return Response.json({
      text: result.text,
      question: input.question,
      chatId,
      sessionId,
      executionId: randomUUID(),
      agentFlowExecutedData: result.executed,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
