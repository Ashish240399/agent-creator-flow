import "server-only";

import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import { FlowDefinitionSchema, type FlowDefinition, type FlowNode } from "@/lib/agentflow/types";
import { AppError } from "@/lib/server/errors";

export type ChatHistoryItem = { role: "user" | "assistant"; content: string };

export type AgentflowEvent = {
  nodeId: string;
  nodeType: string;
  label: string;
  status: "INPROGRESS" | "FINISHED" | "ERROR";
  input?: string;
  output?: string;
  elapsedMs?: number;
};

export type RunAgentflowOptions = {
  flowId: string;
  flowData: FlowDefinition;
  question: string;
  history: ChatHistoryItem[];
  onToken?: (token: string) => void;
  onEvent?: (event: AgentflowEvent) => void;
};

type NodeConfig = Record<string, unknown>;

function objectValue(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nodeConfig(node: FlowNode): NodeConfig {
  return objectValue(node.data.config);
}

function stringConfig(config: NodeConfig, key: string, fallback: string): string {
  const value = config[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeNodeType(node: FlowNode): string {
  const dataType = node.data.nodeType ?? node.data.kind ?? node.type ?? "";
  return String(dataType).toLowerCase().replace(/[\s_-]/g, "");
}

function canonicalNodeType(node: FlowNode): string {
  const normalized = normalizeNodeType(node);
  if (normalized.includes("start")) return "start";
  if (normalized.includes("condition")) return "condition";
  if (normalized.includes("directreply")) return "directReply";
  if (normalized.includes("customfunction")) return "customFunction";
  if (normalized === "agent" || normalized.includes("agentagentflow")) return "agent";
  if (normalized === "llm" || normalized.includes("llmagentflow")) return "llm";
  return normalized;
}

export function validateAgentflow(flowData: unknown): FlowDefinition {
  const parsed = FlowDefinitionSchema.safeParse(flowData);
  if (!parsed.success) {
    throw new AppError("Flow data is invalid", 400);
  }

  const flow = parsed.data;
  const starts = flow.nodes.filter((node) => canonicalNodeType(node) === "start");
  if (starts.length !== 1) {
    throw new AppError("An Agentflow must contain exactly one Start node", 400);
  }

  const ids = new Set(flow.nodes.map((node) => node.id));
  if (ids.size !== flow.nodes.length) {
    throw new AppError("Every node must have a unique ID", 400);
  }

  for (const edge of flow.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) {
      throw new AppError("Every edge must connect two nodes in this flow", 400);
    }
    if (edge.source === edge.target) {
      throw new AppError("A node cannot connect to itself", 400);
    }
  }

  const supported = new Set(["start", "agent", "llm", "condition", "directReply", "customFunction"]);
  for (const node of flow.nodes) {
    if (!supported.has(canonicalNodeType(node))) {
      throw new AppError(`Unsupported node: ${String(node.data.label ?? node.id)}`, 400);
    }
  }

  return flow;
}

function textFromChunk(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part !== "object" || part === null || !("text" in part)) return "";
      return typeof part.text === "string" ? part.text : "";
    })
    .join("");
}

function conditionResult(input: string, config: NodeConfig): boolean {
  const operator = stringConfig(config, "operator", "contains").toLowerCase();
  const expected = stringConfig(config, "value", "");
  const normalizedInput = input.trim().toLowerCase();
  const normalizedExpected = expected.trim().toLowerCase();

  switch (operator) {
    case "equals":
    case "equal":
    case "eq":
      return normalizedInput === normalizedExpected;
    case "not equals":
    case "neq":
      return normalizedInput !== normalizedExpected;
    case "is not empty":
      return normalizedInput.length > 0;
    case "contains":
    default:
      return normalizedInput.includes(normalizedExpected);
  }
}

async function streamModelResponse(
  node: FlowNode,
  input: string,
  history: ChatHistoryItem[],
  onToken?: (token: string) => void,
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new AppError("OPENAI_API_KEY is not configured on the server", 503);

  const config = nodeConfig(node);
  const modelName = stringConfig(config, "model", "gpt-6-luna");
  const systemPrompt = stringConfig(config, "systemPrompt", "You are a helpful assistant.");
  const reasoningValue = config.reasoningEffort;
  const reasoningEffort = reasoningValue === "medium" || reasoningValue === "high" ? reasoningValue : "low";
  const maxTokensValue = config.maxTokens;
  const maxTokens = typeof maxTokensValue === "number" ? maxTokensValue : 1200;

  if (systemPrompt.length > 12_000) {
    throw new AppError("System prompt is too long", 400);
  }

  const model = new ChatOpenAI({
    apiKey,
    model: modelName,
    maxTokens: Math.min(4096, Math.max(1, maxTokens)),
    streaming: true,
    useResponsesApi: true,
    reasoning: { effort: reasoningEffort },
  });
  const messages = [
    new SystemMessage(systemPrompt),
    ...history.map((message) =>
      message.role === "assistant"
        ? new AIMessage(message.content)
        : new HumanMessage(message.content),
    ),
    new HumanMessage(input),
  ];

  let output = "";
  try {
    const chunks = await model.stream(messages);
    for await (const chunk of chunks) {
      const token = textFromChunk(chunk.content);
      if (!token) continue;
      output += token;
      onToken?.(token);
    }
  } catch {
    throw new AppError(
      "The model request failed. Check the server API key, selected model, and account limits.",
      502,
    );
  }

  return output;
}

export async function runAgentflow(options: RunAgentflowOptions): Promise<{
  text: string;
  executed: AgentflowEvent[];
}> {
  const flow = validateAgentflow(options.flowData);
  const nodeById = new Map(flow.nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, typeof flow.edges>();
  for (const edge of flow.edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  }

  const startNode = flow.nodes.find((node) => canonicalNodeType(node) === "start");
  if (!startNode) throw new AppError("Start node not found", 400);

  const visited = new Set<string>();
  const executed: AgentflowEvent[] = [];
  let currentNodeId: string | undefined = startNode.id;
  let currentInput = options.question;

  for (let step = 0; currentNodeId && step < 100; step += 1) {
    if (visited.has(currentNodeId)) {
      throw new AppError("This flow contains a loop that is not supported yet", 400);
    }
    visited.add(currentNodeId);

    const node = nodeById.get(currentNodeId);
    if (!node) throw new AppError("Flow references a missing node", 400);

    const type = canonicalNodeType(node);
    const label = stringConfig(node.data, "label", type);
    const beganAt = Date.now();
    const started: AgentflowEvent = {
      nodeId: node.id,
      nodeType: type,
      label,
      status: "INPROGRESS",
      input: currentInput,
    };
    options.onEvent?.(started);

    try {
      let result = currentInput;
      let branch: "true" | "false" | undefined;

      if (type === "start") {
        result = options.question;
      } else if (type === "agent" || type === "llm") {
        result = await streamModelResponse(node, currentInput, options.history, options.onToken);
      } else if (type === "directReply") {
        const message = stringConfig(nodeConfig(node), "message", "");
        result = message.replaceAll("{{input}}", currentInput);
        if (!result) throw new AppError("Direct Reply needs a message", 400);
        options.onToken?.(result);
      } else if (type === "condition") {
        branch = conditionResult(currentInput, nodeConfig(node)) ? "true" : "false";
      } else if (type === "customFunction") {
        throw new AppError(
          "Custom Function is disabled until isolated code execution is configured",
          501,
        );
      }

      currentInput = result;
      const finished: AgentflowEvent = {
        ...started,
        status: "FINISHED",
        output: result,
        elapsedMs: Date.now() - beganAt,
      };
      executed.push(finished);
      options.onEvent?.(finished);

      const nextEdges = outgoing.get(node.id) ?? [];
      if (branch) {
        currentNodeId =
          nextEdges.find((edge) => edge.sourceHandle?.toLowerCase().includes(branch!))?.target ??
          nextEdges[branch === "true" ? 0 : 1]?.target;
      } else {
        currentNodeId = nextEdges[0]?.target;
      }
    } catch (error) {
      const failed: AgentflowEvent = {
        ...started,
        status: "ERROR",
        elapsedMs: Date.now() - beganAt,
      };
      executed.push(failed);
      options.onEvent?.(failed);
      throw error;
    }
  }

  if (currentNodeId) throw new AppError("Flow exceeded the 100 step execution limit", 400);
  return { text: currentInput, executed };
}
