import "server-only";

// Follow-up prompts (PRD 10.4): after an answer, suggest a few questions the person might ask next.
// Uses the model and key of one of the flow's own Agent or LLM nodes, so no separate key is needed.

import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { createChatModel, type EngineCredential } from "@/lib/agentflow/models";
import { canonicalNodeKind, nodeConfig } from "@/lib/agentflow/nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";

export const MAX_FOLLOW_UPS = 3;
const FOLLOW_UP_TIMEOUT_MS = 15_000;

export const DEFAULT_FOLLOW_UP_INSTRUCTIONS =
  "Suggest up to 3 short follow-up questions the user is likely to ask next, written as the user would type them. Each under 80 characters.";

/** The node whose model writes the suggestions: the chosen one, or else the flow's first Agent or LLM node. */
export function followUpModelNode(flowData: Pick<FlowDefinition, "nodes">, nodeId: string) {
  const models = flowData.nodes.filter((node) => ["agent", "llm"].includes(canonicalNodeKind(node)));
  return models.find((node) => node.id === nodeId) ?? models[0];
}

/** Reads the model's reply: a JSON array, or one question per line. Drops numbering, quotes and duplicates. */
export function parseFollowUps(text: string): string[] {
  const trimmed = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let items: unknown[] = [];
  const arrayText = /\[[\s\S]*\]/.exec(trimmed)?.[0];
  if (arrayText) {
    try {
      const parsed: unknown = JSON.parse(arrayText);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      // Not JSON: fall back to lines.
    }
  }
  if (!items.length) items = trimmed.split("\n");
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const clean = item.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^["'“]|["'”]$/g, "").trim();
    if (!clean || clean.length > 200 || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    result.push(clean);
    if (result.length >= MAX_FOLLOW_UPS) break;
  }
  return result;
}

/**
 * Asks the model for follow-up questions. Never throws: suggestions are optional, so a failure or a slow model
 * gives an empty list instead of spoiling the answer.
 */
export async function generateFollowUps(input: {
  flowData: Pick<FlowDefinition, "nodes">;
  nodeId: string;
  instructions: string;
  credentials: Record<string, EngineCredential>;
  question: string;
  answer: string;
  signal?: AbortSignal;
}): Promise<string[]> {
  const node = followUpModelNode(input.flowData, input.nodeId);
  if (!node || !input.answer.trim()) return [];
  try {
    const config = nodeConfig(node);
    const model = createChatModel({ config: { provider: config.provider, model: config.model, credentialId: config.credentialId, reasoningEffort: "low" }, credentials: input.credentials, maxTokens: 300 });
    const signal = input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS)]) : AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS);
    const stream = await model.stream([
      new SystemMessage(`${input.instructions.trim() || DEFAULT_FOLLOW_UP_INSTRUCTIONS}\nReply with only a JSON array of strings, in the language of the conversation.`),
      new HumanMessage(`User asked:\n${input.question.slice(0, 4000)}\n\nAssistant answered:\n${input.answer.slice(0, 8000)}`),
    ], { signal });
    let text = "";
    for await (const chunk of stream) {
      const content = chunk.content;
      text += typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part === "object" && part && "text" in part ? String(part.text) : "")).join("") : "";
    }
    return parseFollowUps(text);
  } catch {
    return [];
  }
}
