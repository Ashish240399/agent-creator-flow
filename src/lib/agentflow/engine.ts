import "server-only";

// The execution engine has no dependency on Next.js or the database. Persistence happens
// through the onCheckpoint hook so the engine can move into a worker process later.

import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import {
  canonicalNodeKind,
  collectFlowIssues,
  conditionHandle,
  conditionRules,
  ELSE_HANDLE,
  evaluateCondition,
  keyValueList,
  nodeConfig,
  usesLegacyConditionHandles,
} from "@/lib/agentflow/nodes";
import { FlowDefinitionSchema, type FlowDefinition, type FlowEdge, type FlowNode } from "@/lib/agentflow/types";
import { AppError } from "@/lib/server/errors";

export type ChatHistoryItem = { role: "user" | "assistant"; content: string };

export type NodeStatus = "INPROGRESS" | "FINISHED" | "ERROR" | "STOPPED" | "TERMINATED" | "TIMEOUT";

export type AgentflowEvent = {
  nodeId: string;
  nodeType: string;
  label: string;
  status: NodeStatus;
  input?: string;
  output?: string;
  /** Branch taken by a Condition node. */
  branch?: string;
  state?: Record<string, string>;
  startedAt?: string;
  elapsedMs?: number;
  error?: string;
};

export type CheckpointSnapshot = {
  status: NodeStatus;
  executed: AgentflowEvent[];
  state: Record<string, string>;
};

export type RunAgentflowOptions = {
  flowId: string;
  flowData: FlowDefinition;
  question: string;
  chatId: string;
  sessionId: string;
  /** Stored conversation for this session, oldest first. */
  history: ChatHistoryItem[];
  /** Initial state additions from overrideConfig.startState, applied to declared keys only. */
  startState?: Record<string, string>;
  signal?: AbortSignal;
  /** Wall-clock budget for the whole run. */
  timeoutMs?: number;
  onToken?: (token: string) => void;
  onEvent?: (event: AgentflowEvent) => void;
  onCheckpoint?: (snapshot: CheckpointSnapshot) => Promise<void>;
};

export type RunResult = {
  text: string;
  executed: AgentflowEvent[];
  state: Record<string, string>;
};

const MAX_STEPS = 100;
const DEFAULT_TIMEOUT_MS = 280_000;
const DEFAULT_MEMORY_WINDOW = 20;

type RunContext = {
  flowId: string;
  chatId: string;
  sessionId: string;
  question: string;
  history: ChatHistoryItem[];
  state: Record<string, string>;
  outputs: Map<string, string>;
};

function stringConfig(config: Record<string, unknown>, key: string, fallback: string): string {
  const value = config[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function validateAgentflow(flowData: unknown): FlowDefinition {
  const parsed = FlowDefinitionSchema.safeParse(flowData);
  if (!parsed.success) throw new AppError("Flow data is invalid", 400);
  const blocking = collectFlowIssues(parsed.data).filter((issue) => issue.severity === "error");
  if (blocking.length) throw new AppError(blocking[0].message, 400);
  return parsed.data;
}

function formatHistory(history: ChatHistoryItem[]): string {
  return history.map((item) => `${item.role === "user" ? "User" : "Assistant"}: ${item.content}`).join("\n");
}

function readPath(value: unknown, path: string[]): unknown {
  let current = value;
  for (const segment of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function stringify(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Resolves {{ ... }} references. Unknown references are left as written so mistakes stay visible. */
export function resolveVariables(template: string, ctx: RunContext, previousOutput: string, extra: Record<string, string> = {}): string {
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (match, rawKey: string) => {
    const key = rawKey.trim();
    if (key in extra) return extra[key];
    if (key === "question" || key === "$flow.input") return ctx.question;
    if (key === "input") return previousOutput;
    if (key === "chat_history") return formatHistory(ctx.history);
    if (key === "current_date_time") return new Date().toISOString();
    if (key === "$flow.sessionId") return ctx.sessionId;
    if (key === "$flow.chatId") return ctx.chatId;
    if (key === "$flow.chatflowId") return ctx.flowId;
    if (key.startsWith("$flow.state.")) {
      const stateKey = key.slice("$flow.state.".length);
      return stateKey in ctx.state ? ctx.state[stateKey] : match;
    }

    const [nodeId, field, ...path] = key.split(".");
    if (field === "output" && ctx.outputs.has(nodeId)) {
      const output = ctx.outputs.get(nodeId)!;
      if (!path.length) return output;
      try {
        return stringify(readPath(JSON.parse(output), path));
      } catch {
        return "";
      }
    }
    return match;
  });
}

function textFromChunk(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part === "object" && part !== null && "text" in part && typeof part.text === "string" ? part.text : ""))
    .join("");
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError" || /abort/i.test(error.message));
}

async function callModel(
  node: FlowNode,
  ctx: RunContext,
  input: string,
  history: ChatHistoryItem[],
  signal: AbortSignal,
  onToken?: (token: string) => void,
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new AppError("OPENAI_API_KEY is not configured on the server", 503);

  const config = nodeConfig(node);
  const modelName = stringConfig(config, "model", "gpt-6-luna");
  const systemPrompt = resolveVariables(stringConfig(config, "systemPrompt", "You are a helpful assistant."), ctx, input);
  const reasoningValue = config.reasoningEffort;
  const reasoningEffort = reasoningValue === "medium" || reasoningValue === "high" ? reasoningValue : "low";
  const maxTokens = typeof config.maxTokens === "number" && Number.isFinite(config.maxTokens) ? config.maxTokens : 1200;

  if (systemPrompt.length > 20_000) throw new AppError("System prompt is too long after resolving variables", 400);

  const model = new ChatOpenAI({
    apiKey,
    model: modelName,
    maxTokens: Math.min(4096, Math.max(1, Math.round(maxTokens))),
    streaming: true,
    useResponsesApi: true,
    reasoning: { effort: reasoningEffort },
  });

  const messages = [
    new SystemMessage(systemPrompt),
    ...history.map((message) => (message.role === "assistant" ? new AIMessage(message.content) : new HumanMessage(message.content))),
    new HumanMessage(input),
  ];

  let output = "";
  try {
    const stream = await model.stream(messages, { signal });
    for await (const chunk of stream) {
      const token = textFromChunk(chunk.content);
      if (!token) continue;
      output += token;
      onToken?.(token);
    }
  } catch (error) {
    if (signal.aborted || isAbort(error)) throw error;
    throw new AppError("The model request failed. Check the server API key, selected model, and account limits.", 502);
  }
  return output;
}

function memoryFor(config: Record<string, unknown>, history: ChatHistoryItem[]): ChatHistoryItem[] {
  if (config.memory === false) return [];
  const windowSize = typeof config.memoryWindow === "number" && config.memoryWindow > 0 ? Math.floor(config.memoryWindow) : DEFAULT_MEMORY_WINDOW;
  // A window counts turns; each turn is a user and an assistant message.
  return history.slice(-windowSize * 2);
}

function applyStateUpdates(node: FlowNode, ctx: RunContext, previousOutput: string, output: string) {
  for (const update of keyValueList(nodeConfig(node).updateFlowState)) {
    if (!(update.key in ctx.state)) continue; // Only declared keys can change.
    ctx.state[update.key] = resolveVariables(update.value, ctx, previousOutput, { output });
  }
}

function nextNodeId(edges: FlowEdge[], handle: string | undefined): string | undefined {
  if (handle === undefined) return edges[0]?.target;
  return edges.find((edge) => (edge.sourceHandle ?? "") === handle)?.target;
}

export async function runAgentflow(options: RunAgentflowOptions): Promise<RunResult> {
  const flow = validateAgentflow(options.flowData);
  const nodeById = new Map(flow.nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, FlowEdge[]>();
  for (const edge of flow.edges) outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);

  const startNode = flow.nodes.find((node) => canonicalNodeKind(node) === "start")!;
  const startConfig = nodeConfig(startNode);

  const state: Record<string, string> = {};
  for (const item of keyValueList(startConfig.flowState)) state[item.key] = item.value;
  for (const [key, value] of Object.entries(options.startState ?? {})) {
    if (key in state) state[key] = value;
  }

  const ctx: RunContext = {
    flowId: options.flowId,
    chatId: options.chatId,
    sessionId: options.sessionId,
    question: options.question,
    history: startConfig.ephemeralMemory === true ? [] : options.history,
    state,
    outputs: new Map(),
  };

  const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  const stopStatus = (): NodeStatus => (timeoutSignal.aborted ? "TIMEOUT" : "STOPPED");

  const executed: AgentflowEvent[] = [];
  const visited = new Set<string>();
  let currentNodeId: string | undefined = startNode.id;
  let previousOutput = options.question;
  let streamedAnything = false;
  const emitToken = (token: string) => {
    streamedAnything = true;
    options.onToken?.(token);
  };

  for (let step = 0; currentNodeId; step += 1) {
    if (step >= MAX_STEPS) throw new AppError(`Flow exceeded the ${MAX_STEPS} step limit`, 400);
    if (visited.has(currentNodeId)) throw new AppError("This flow revisits a node. Loops arrive with the Loop node.", 400);
    visited.add(currentNodeId);

    const node = nodeById.get(currentNodeId);
    if (!node) throw new AppError("Flow references a missing node", 400);

    const kind = canonicalNodeKind(node);
    const config = nodeConfig(node);
    const label = typeof node.data.label === "string" && node.data.label.trim() ? node.data.label : kind;
    const beganAt = Date.now();
    const started: AgentflowEvent = {
      nodeId: node.id,
      nodeType: kind,
      label,
      status: "INPROGRESS",
      input: previousOutput,
      startedAt: new Date(beganAt).toISOString(),
    };

    if (signal.aborted) {
      const stopped = { ...started, status: stopStatus(), elapsedMs: 0 };
      executed.push(stopped);
      options.onEvent?.(stopped);
      await options.onCheckpoint?.({ status: stopped.status, executed, state: { ...ctx.state } });
      throw stopStatus() === "TIMEOUT" ? new AppError("The run hit the 5 minute limit and was stopped.", 504) : new AppError("The run was stopped.", 499);
    }

    options.onEvent?.(started);
    const nodeEdges = outgoing.get(node.id) ?? [];
    const isTerminal = nodeEdges.length === 0;

    try {
      let output = previousOutput;
      let handle: string | undefined;

      if (kind === "start") {
        output = ctx.question;
      } else if (kind === "agent" || kind === "llm") {
        const inputTemplate = typeof config.inputMessage === "string" && config.inputMessage.trim() ? config.inputMessage : "{{ input }}";
        const input = resolveVariables(inputTemplate, ctx, previousOutput);
        started.input = input;
        // Only the last step streams to the user; earlier steps feed later ones.
        output = await callModel(node, ctx, input, memoryFor(config, ctx.history), signal, isTerminal ? emitToken : undefined);
      } else if (kind === "directReply") {
        output = resolveVariables(String(config.message ?? ""), ctx, previousOutput);
        if (!output.trim()) throw new AppError(`${label} needs a reply message`, 400);
        emitToken(output);
      } else if (kind === "condition") {
        const rules = conditionRules(config);
        const legacy = usesLegacyConditionHandles(config);
        const matched = rules.findIndex((rule) =>
          evaluateCondition(rule, resolveVariables(rule.value1, ctx, previousOutput), resolveVariables(rule.value2, ctx, previousOutput)),
        );
        handle = legacy ? (matched === 0 ? "true" : "false") : matched >= 0 ? conditionHandle(matched) : ELSE_HANDLE;
      } else if (kind === "customFunction") {
        throw new AppError("Custom Function is disabled until isolated code execution is configured", 501);
      }

      if (kind !== "condition") applyStateUpdates(node, ctx, previousOutput, output);
      ctx.outputs.set(node.id, output);
      previousOutput = output;

      const finished: AgentflowEvent = {
        ...started,
        status: "FINISHED",
        output,
        branch: handle,
        state: { ...ctx.state },
        elapsedMs: Date.now() - beganAt,
      };
      executed.push(finished);
      options.onEvent?.(finished);
      await options.onCheckpoint?.({ status: "INPROGRESS", executed, state: { ...ctx.state } });

      currentNodeId = nextNodeId(nodeEdges, handle);
    } catch (error) {
      const aborted = signal.aborted || isAbort(error);
      const status: NodeStatus = aborted ? stopStatus() : "ERROR";
      const message = aborted
        ? status === "TIMEOUT" ? "The run hit the 5 minute limit and was stopped." : "The run was stopped."
        : error instanceof AppError ? error.message : "This step failed.";
      const failed: AgentflowEvent = { ...started, status, error: message, state: { ...ctx.state }, elapsedMs: Date.now() - beganAt };
      executed.push(failed);
      options.onEvent?.(failed);
      await options.onCheckpoint?.({ status, executed, state: { ...ctx.state } }).catch(() => undefined);
      if (aborted) throw new AppError(message, status === "TIMEOUT" ? 504 : 499);
      throw error;
    }
  }

  // A run can end on a step that does not stream (for example a Condition with no branch connected).
  if (!streamedAnything && previousOutput) options.onToken?.(previousOutput);

  await options.onCheckpoint?.({ status: "FINISHED", executed, state: { ...ctx.state } });
  return { text: previousOutput, executed, state: { ...ctx.state } };
}
