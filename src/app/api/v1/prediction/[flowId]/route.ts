import { randomUUID } from "node:crypto";
import { z } from "zod";
import { runAgentflow, type AgentflowEvent, type ChatHistoryItem, type NodeStatus } from "@/lib/agentflow/engine";
import { addChatMessage, loadSessionHistory } from "@/lib/server/chat-messages";
import { retrieveStoreChunks } from "@/lib/server/document-stores";
import { AppError, errorJson, errorResponse } from "@/lib/server/errors";
import { checkpointExecution, finishExecution, startExecution } from "@/lib/server/executions";
import { getFlow } from "@/lib/server/flows";
import { prepareFlowRunResources } from "@/lib/server/flow-run-resources";
import { executeHttpNode } from "@/lib/server/http-node";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";
const maxRequestBytes = 1_000_000;
// Leave headroom under the 300 second function limit to close the stream cleanly.
const RUN_TIMEOUT_MS = 280_000;

const requestSchema = z.object({
  question: z.string().trim().min(1).max(20_000),
  streaming: z.boolean().optional().default(false),
  chatId: z.string().max(160).optional(),
  overrideConfig: z
    .object({
      sessionId: z.string().max(160).optional(),
      startState: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    })
    .optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "userMessage", "apiMessage"]),
        content: z.string().max(20_000),
      }),
    )
    .max(100)
    .optional(),
});

type RouteContext = { params: Promise<{ flowId: string }> };

function safeErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  return "The flow could not be completed";
}

function statusFromError(error: unknown): NodeStatus {
  if (error instanceof AppError && error.status === 504) return "TIMEOUT";
  if (error instanceof AppError && error.status === 499) return "STOPPED";
  return "ERROR";
}

function eventStream(run: (emit: (event: string, data: unknown) => void) => Promise<void>): Response {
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
    },
  });
}

function normalizeHistory(history: NonNullable<z.infer<typeof requestSchema>["history"]>): ChatHistoryItem[] {
  return history.map((item) => ({
    role: item.role === "assistant" || item.role === "apiMessage" ? "assistant" : "user",
    content: item.content,
  }));
}

export async function POST(request: Request, { params }: RouteContext) {
  try {
    const { flowId } = await params;
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > maxRequestBytes) return errorJson(413, "Request body is too large");
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > maxRequestBytes) return errorJson(413, "Request body is too large");
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return errorJson(400, "Request body must be valid JSON");
    }
    const input = requestSchema.parse(body);

    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return errorJson(404, "Flow not found");

    const { credentials, vars, toolActions } = await prepareFlowRunResources(session.workspaceId, flow.flowData);

    const chatId = input.chatId || randomUUID();
    const sessionId = input.overrideConfig?.sessionId || chatId;
    const startState = Object.fromEntries(
      Object.entries(input.overrideConfig?.startState ?? {}).map(([key, value]) => [key, String(value)]),
    );

    // Callers that manage memory themselves send history; otherwise use the stored session.
    const history = input.history?.length
      ? normalizeHistory(input.history)
      : await loadSessionHistory(session.workspaceId, flowId, sessionId);

    const execution = await startExecution({ workspaceId: session.workspaceId, agentflowId: flowId, sessionId, chatId });
    const base = { workspaceId: session.workspaceId, chatflowid: flowId, chatId, sessionId, chatType: "INTERNAL" as const };
    await addChatMessage({ ...base, role: "userMessage", content: input.question, executionId: execution.id });

    const runNested = async (targetId: string, question: string, ancestry: string[]): Promise<string> => {
      if (ancestry.includes(targetId) || ancestry.length >= 4) throw new AppError("Subflow recursion limit reached", 400);
      const child = await getFlow(session.workspaceId, targetId);
      if (!child) throw new AppError("Selected subflow is unavailable", 400);
      const resources = await prepareFlowRunResources(session.workspaceId, child.flowData);
      const result = await runAgentflow({
        flowId: targetId,
        flowData: child.flowData,
        question,
        chatId,
        sessionId,
        history: [],
        ...resources,
        httpRequest: executeHttpNode,
        retrieveChunks: (storeIds, query, topK) => retrieveStoreChunks(session.workspaceId, storeIds, query, topK),
        executeFlow: (id, text) => runNested(id, text, [...ancestry, targetId]),
        signal: request.signal,
        timeoutMs: RUN_TIMEOUT_MS,
      });
      return result.text;
    };

    const run = (callbacks: { onToken?: (token: string) => void; onEvent?: (event: AgentflowEvent) => void }) =>
      runAgentflow({
        flowId,
        flowData: flow.flowData,
        question: input.question,
        chatId,
        sessionId,
        history,
        startState,
        credentials,
        vars,
        toolActions,
        httpRequest: executeHttpNode,
        retrieveChunks: (storeIds, query, topK) => retrieveStoreChunks(session.workspaceId, storeIds, query, topK),
        executeFlow: (id, text) => runNested(id, text, [flowId]),
        signal: request.signal,
        timeoutMs: RUN_TIMEOUT_MS,
        ...callbacks,
        onCheckpoint: (snapshot) => checkpointExecution(session.workspaceId, execution.id, snapshot),
      });

    const saveAnswer = (text: string, executed: AgentflowEvent[]) =>
      addChatMessage({ ...base, role: "apiMessage", content: text, executionId: execution.id, agentFlowExecutedData: executed });

    if (input.streaming) {
      return eventStream(async (emit) => {
        emit("start", { flowId, chatId, sessionId, executionId: execution.id });
        try {
          const result = await run({
            onToken: (token) => emit("token", { token }),
            onEvent: (event) => emit("agentFlowEvent", event),
          });
          const answer = await saveAnswer(result.text, result.executed);
          emit("metadata", { chatId, chatMessageId: answer.id, sessionId, question: input.question, executionId: execution.id });
          emit("agentFlowExecutedData", result.executed);
          emit("end", { text: result.text, chatId, sessionId, executionId: execution.id });
        } catch (error) {
          const status = statusFromError(error);
          await finishExecution(session.workspaceId, execution.id, status).catch(() => undefined);
          emit(status === "STOPPED" ? "abort" : "error", { message: safeErrorMessage(error), status });
          emit("end", { chatId, sessionId, executionId: execution.id });
        }
      });
    }

    try {
      const result = await run({});
      const answer = await saveAnswer(result.text, result.executed);
      return Response.json({
        text: result.text,
        question: input.question,
        chatId,
        chatMessageId: answer.id,
        sessionId,
        memoryType: "Buffer Window",
        executionId: execution.id,
        agentFlowExecutedData: result.executed,
      });
    } catch (error) {
      await finishExecution(session.workspaceId, execution.id, statusFromError(error)).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    return errorResponse(error);
  }
}
