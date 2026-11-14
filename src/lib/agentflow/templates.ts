import { z } from "zod";
import { MAX_FLOW_NAME_LENGTH, stripCredentialReferences } from "@/lib/agentflow/flow-transfer";
import type { FlowDefinition, FlowEdge, FlowNode } from "@/lib/agentflow/types";
import type { NodeKind } from "@/lib/agentflow/nodes";

/** A starting point for a new flow: one of the built-in patterns, or a workspace's own. */
export type FlowTemplate = {
  id: string;
  name: string;
  description: string;
  usecases: string[];
  builtIn: boolean;
  flowData: FlowDefinition;
  createdAt?: string;
};

/** What the gallery lists: everything but the graph, which is fetched on Preview or Use. */
export type FlowTemplateSummary = Omit<FlowTemplate, "flowData"> & { nodeCount: number };

export const MAX_TEMPLATE_USECASES = 6;
export const MAX_USECASE_LENGTH = 30;

/** "Save as template" form: the flow to copy, plus how it is listed. Use cases arrive as comma-separated text. */
export const templateInputSchema = z.object({
  flowId: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(MAX_FLOW_NAME_LENGTH),
  description: z.string().trim().max(500).optional(),
  usecases: z.union([z.string().max(200), z.array(z.string().max(60)).max(20)]).optional(),
});

/** Splits on commas, trims, drops empty and repeated tags (ignoring case), and caps count and length. */
export function normalizeUsecases(raw: string | string[] | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : (raw ?? "").split(",");
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const tag = String(part).trim().replace(/\s+/g, " ").slice(0, MAX_USECASE_LENGTH).trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    result.push(tag);
    if (result.length === MAX_TEMPLATE_USECASES) break;
  }
  return result;
}

/** The graph a template stores: no credential references and no leftover run status. A deep copy. */
export function templateFlowData(flowData: FlowDefinition): FlowDefinition {
  const copy = stripCredentialReferences(structuredClone(flowData));
  copy.nodes = copy.nodes.map((node) => {
    const data = { ...node.data };
    delete data.status;
    return { ...node, data };
  });
  return copy;
}

/** Collapses runs of spaces and tabs, keeps at most one blank line, and trims. */
export function normalizeDescription(text: string | undefined): string {
  return (text ?? "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Nodes a person sees as steps: sticky notes are left out. */
export function templateNodeCount(flowData: Pick<FlowDefinition, "nodes">): number {
  return flowData.nodes.filter((node) => node.data?.nodeType !== "stickyNote").length;
}

export function summarizeTemplate(template: FlowTemplate): FlowTemplateSummary {
  const { flowData, ...rest } = template;
  return { ...rest, nodeCount: templateNodeCount(flowData) };
}

// Helpers for writing the built-in templates.

export const TEMPLATE_MODEL = { provider: "openai", model: "gpt-6-luna" } as const;

/** Model settings shared by Agent and LLM nodes, matching what the canvas gives a new node. */
export function modelConfig(systemPrompt: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...TEMPLATE_MODEL,
    systemPrompt,
    inputMessage: "{{ input }}",
    reasoningEffort: "low",
    maxTokens: 1200,
    memory: true,
    memoryType: "windowSize",
    memoryWindow: 20,
    ...extra,
  };
}

export function templateNode(id: string, nodeType: NodeKind, label: string, x: number, y: number, config: Record<string, unknown>): FlowNode {
  return { id, type: "agentFlowNode", position: { x, y }, data: { nodeType, label, config } };
}

export function templateEdge(source: string, target: string, sourceHandle = "output"): FlowEdge {
  return { id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target, targetHandle: "input", type: "smoothstep" };
}
