// Assistants (PRD 5.1) are flows with one Start node and one Agent, edited through a form instead of the canvas.
// Shared by the Assistant builder and tests. No server-only imports here.

import { ANNOTATION_KINDS, canonicalNodeKind, nodeConfig } from "@/lib/agentflow/nodes";
import type { FlowDefinition, FlowNode } from "@/lib/agentflow/types";

export const ASSISTANT_START_ID = "start-1";
export const ASSISTANT_AGENT_ID = "agent-1";

export function defaultAssistantConfig(credentialId?: string): Record<string, unknown> {
  return {
    provider: "openai",
    model: "gpt-6-luna",
    ...(credentialId ? { credentialId } : {}),
    systemPrompt: "You are a helpful assistant. Be clear, accurate, and concise.",
    inputMessage: "{{ input }}",
    reasoningEffort: "low",
    maxTokens: 1200,
    memory: true,
    memoryType: "windowSize",
    memoryWindow: 20,
    knowledgeMode: "context",
    returnSources: true,
    topK: 5,
    toolIds: [],
    storeIds: [],
  };
}

/** Builds the flow for an assistant from the Agent's settings. */
export function assistantFlowData(agentConfig: Record<string, unknown>, label = "Assistant"): FlowDefinition {
  const start: FlowNode = { id: ASSISTANT_START_ID, type: "agentFlowNode", position: { x: 100, y: 240 }, data: { nodeType: "start", label: "Start", config: { ephemeralMemory: false, flowState: [] } } };
  const agent: FlowNode = { id: ASSISTANT_AGENT_ID, type: "agentFlowNode", position: { x: 440, y: 240 }, data: { nodeType: "agent", label, config: agentConfig } };
  return {
    nodes: [start, agent],
    edges: [{ id: "start-to-agent", source: ASSISTANT_START_ID, sourceHandle: "output", target: ASSISTANT_AGENT_ID, targetHandle: "input", type: "smoothstep" }],
  };
}

/**
 * The Agent's settings when the flow still has the assistant shape (Start connected to one Agent, plus notes).
 * Returns null when the flow was changed on the canvas into something the form cannot show.
 */
export function assistantAgentConfig(flowData: FlowDefinition): { agentId: string; label: string; config: Record<string, unknown> } | null {
  const steps = flowData.nodes.filter((node) => !ANNOTATION_KINDS.has(canonicalNodeKind(node)));
  if (steps.length !== 2) return null;
  const start = steps.find((node) => canonicalNodeKind(node) === "start");
  const agent = steps.find((node) => canonicalNodeKind(node) === "agent");
  if (!start || !agent || agent.parentId) return null;
  if (!flowData.edges.some((edge) => edge.source === start.id && edge.target === agent.id)) return null;
  return { agentId: agent.id, label: String(agent.data.label ?? "Assistant"), config: nodeConfig(agent) };
}
