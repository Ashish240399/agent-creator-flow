// Shared by the canvas and the execution engine. No server-only imports here.

import type { FlowDefinition, FlowEdge, FlowNode } from "@/lib/agentflow/types";
import { formDefinitionIssues, formFields } from "@/lib/agentflow/start-form";

export type NodeKind = "start" | "agent" | "llm" | "condition" | "conditionAgent" | "loop" | "executeFlow" | "directReply" | "customFunction" | "retriever" | "tool" | "http" | "iteration" | "humanInput" | "stickyNote";

export const SUPPORTED_NODE_KINDS: NodeKind[] = ["start", "agent", "llm", "condition", "conditionAgent", "loop", "executeFlow", "directReply", "customFunction", "retriever", "tool", "http", "iteration", "humanInput", "stickyNote"];

/** Source handles of a Human Input node. */
export const PROCEED_HANDLE = "proceed";
export const REJECT_HANDLE = "reject";

/** Custom Function input variables become `$name` globals, so names must be identifiers. */
export const CODE_VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;
const RESERVED_CODE_VARIABLES = new Set(["input", "vars", "flow", "iteration"]);

/** Canvas-only node kinds that never execute. */
export const ANNOTATION_KINDS = new Set<string>(["stickyNote"]);

export const MAX_ITERATION_ITEMS = 50;

export type StructuredField = { key: string; type: "string" | "number" | "boolean" | "enum" | "array" | "object"; enumValues?: string; description?: string };

/** Reads the LLM node's JSON structured output table. */
export function structuredFields(value: unknown): StructuredField[] {
  if (!Array.isArray(value)) return [];
  const types = ["string", "number", "boolean", "enum", "array", "object"];
  return value
    .map(record)
    .map((item) => ({
      key: String(item.key ?? "").trim(),
      type: (types.includes(String(item.type)) ? item.type : "string") as StructuredField["type"],
      enumValues: String(item.enumValues ?? ""),
      description: String(item.description ?? ""),
    }))
    .filter((item) => /^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(item.key));
}

/** JSON schema for the structured output table. */
export function structuredOutputSchema(fields: StructuredField[]): Record<string, unknown> {
  const property = (field: StructuredField): Record<string, unknown> => {
    const description = field.description ? { description: field.description } : {};
    if (field.type === "enum") {
      const values = (field.enumValues ?? "").split(",").map((item) => item.trim()).filter(Boolean);
      return { type: "string", enum: values.length ? values : [""], ...description };
    }
    if (field.type === "array") return { type: "array", items: { type: "string" }, ...description };
    if (field.type === "object") return { type: "object", additionalProperties: { type: "string" }, ...description };
    return { type: field.type, ...description };
  };
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((field) => [field.key, property(field)])),
    required: fields.map((field) => field.key),
    additionalProperties: false,
  };
}

/** The node ID of the Iteration container a node sits in, if any. */
export function parentOf(node: Pick<FlowNode, "parentId">): string | undefined {
  return typeof node.parentId === "string" && node.parentId ? node.parentId : undefined;
}

/** The child node that runs first inside an Iteration: the one with no incoming edge from a sibling. */
export function iterationEntries(flow: Pick<FlowDefinition, "nodes" | "edges">, iterationId: string): FlowNode[] {
  const children = flow.nodes.filter((node) => parentOf(node) === iterationId && !ANNOTATION_KINDS.has(canonicalNodeKind(node)));
  const childIds = new Set(children.map((node) => node.id));
  return children.filter((node) => !flow.edges.some((edge) => edge.target === node.id && childIds.has(edge.source)));
}

export type ConditionValueType = "string" | "number" | "boolean";

export const CONDITION_OPERATIONS = {
  string: ["equal", "notEqual", "contains", "notContains", "startsWith", "endsWith", "regex", "isEmpty", "notEmpty"],
  number: ["equal", "notEqual", "larger", "largerEqual", "smaller", "smallerEqual", "isEmpty", "notEmpty"],
  boolean: ["equal", "notEqual"],
} as const satisfies Record<ConditionValueType, readonly string[]>;

export type ConditionOperation = (typeof CONDITION_OPERATIONS)[ConditionValueType][number];

export const OPERATION_LABELS: Record<ConditionOperation, string> = {
  equal: "Equals",
  notEqual: "Does not equal",
  contains: "Contains",
  notContains: "Does not contain",
  startsWith: "Starts with",
  endsWith: "Ends with",
  regex: "Matches regex",
  isEmpty: "Is empty",
  notEmpty: "Is not empty",
  larger: "Larger than",
  largerEqual: "Larger or equal",
  smaller: "Smaller than",
  smallerEqual: "Smaller or equal",
};

/** Operations that do not need a second value. */
export const UNARY_OPERATIONS = new Set<ConditionOperation>(["isEmpty", "notEmpty"]);

export type ConditionRule = {
  type: ConditionValueType;
  value1: string;
  operation: ConditionOperation;
  value2: string;
};

export type KeyValue = { key: string; value: string };

export const ELSE_HANDLE = "else";
export const conditionHandle = (index: number) => `condition-${index}`;

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function canonicalNodeKind(node: Pick<FlowNode, "type" | "data">): string {
  const raw = String(node.data.nodeType ?? node.data.kind ?? node.type ?? "");
  const normalized = raw.toLowerCase().replace(/[\s_-]/g, "");
  if (normalized.includes("start")) return "start";
  if (normalized.includes("stickynote")) return "stickyNote";
  if (normalized.includes("humaninput")) return "humanInput";
  if (normalized.includes("iteration")) return "iteration";
  if (normalized.includes("conditionagent")) return "conditionAgent";
  if (normalized === "loop" || normalized.includes("loopagentflow")) return "loop";
  if (normalized.includes("executeflow")) return "executeFlow";
  if (normalized.includes("condition")) return "condition";
  if (normalized.includes("directreply")) return "directReply";
  if (normalized.includes("customfunction")) return "customFunction";
  if (normalized.includes("retriever")) return "retriever";
  if (normalized === "tool" || normalized.includes("toolagentflow")) return "tool";
  if (normalized === "http" || normalized.includes("httpagentflow")) return "http";
  if (normalized === "agent" || normalized.includes("agentagentflow")) return "agent";
  if (normalized === "llm" || normalized.includes("llmagentflow")) return "llm";
  return normalized;
}

export function nodeConfig(node: Pick<FlowNode, "data">): Record<string, unknown> {
  return record(node.data.config);
}

export function keyValueList(value: unknown): KeyValue[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(record)
    .map((item) => ({ key: String(item.key ?? "").trim(), value: String(item.value ?? "") }))
    .filter((item) => item.key.length > 0);
}

/**
 * Reads the condition list. Flows saved before multi-condition support stored a single
 * `operator`/`value` pair that compared the incoming text; those are mapped here.
 */
export function conditionRules(config: Record<string, unknown>): ConditionRule[] {
  if (Array.isArray(config.conditions)) {
    return config.conditions.map(record).map((item) => {
      const type: ConditionValueType = item.type === "number" || item.type === "boolean" ? item.type : "string";
      const allowed = CONDITION_OPERATIONS[type] as readonly string[];
      const operation = (allowed.includes(String(item.operation)) ? item.operation : "equal") as ConditionOperation;
      return { type, value1: String(item.value1 ?? ""), operation, value2: String(item.value2 ?? "") };
    });
  }
  if (typeof config.operator === "string") {
    const legacy: Record<string, ConditionOperation> = {
      contains: "contains",
      equals: "equal",
      equal: "equal",
      eq: "equal",
      "not equals": "notEqual",
      neq: "notEqual",
      "is not empty": "notEmpty",
    };
    return [{ type: "string", value1: "{{ input }}", operation: legacy[config.operator] ?? "contains", value2: String(config.value ?? "") }];
  }
  return [];
}

/** True when the node still uses the old single true/false handles. */
export function usesLegacyConditionHandles(config: Record<string, unknown>): boolean {
  return !Array.isArray(config.conditions) && typeof config.operator === "string";
}

export function evaluateCondition(rule: ConditionRule, value1: string, value2: string): boolean {
  const left = value1.trim();
  const right = value2.trim();

  if (rule.type === "number") {
    if (rule.operation === "isEmpty") return left === "";
    if (rule.operation === "notEmpty") return left !== "";
    const a = Number(left);
    const b = Number(right);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    switch (rule.operation) {
      case "equal": return a === b;
      case "notEqual": return a !== b;
      case "larger": return a > b;
      case "largerEqual": return a >= b;
      case "smaller": return a < b;
      case "smallerEqual": return a <= b;
      default: return false;
    }
  }

  if (rule.type === "boolean") {
    const truthy = (text: string) => ["true", "1", "yes"].includes(text.toLowerCase());
    return rule.operation === "notEqual" ? truthy(left) !== truthy(right) : truthy(left) === truthy(right);
  }

  const a = left.toLowerCase();
  const b = right.toLowerCase();
  switch (rule.operation) {
    case "equal": return a === b;
    case "notEqual": return a !== b;
    case "contains": return a.includes(b);
    case "notContains": return !a.includes(b);
    case "startsWith": return a.startsWith(b);
    case "endsWith": return a.endsWith(b);
    case "isEmpty": return a === "";
    case "notEmpty": return a !== "";
    case "regex": {
      if (right.length > 500) return false;
      try {
        return new RegExp(right, "i").test(left.slice(0, 20_000));
      } catch {
        return false;
      }
    }
    default: return false;
  }
}

export type FlowIssue = {
  nodeId?: string;
  severity: "error" | "warning";
  message: string;
};

function outgoingEdges(edges: FlowEdge[], nodeId: string) {
  return edges.filter((edge) => edge.source === nodeId);
}

/**
 * Lists every problem that would stop a run or make it behave unexpectedly.
 * Errors block running; warnings are shown but do not block.
 */
export function collectFlowIssues(flow: Pick<FlowDefinition, "nodes" | "edges">, options: { requireCredentials?: boolean } = {}): FlowIssue[] {
  const issues: FlowIssue[] = [];
  const { nodes, edges } = flow;
  const ids = new Set(nodes.map((node) => node.id));
  const label = (node: FlowNode) => String(node.data.label ?? node.id);

  if (ids.size !== nodes.length) issues.push({ severity: "error", message: "Every node must have a unique ID." });

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const starts = nodes.filter((node) => canonicalNodeKind(node) === "start");
  if (starts.length === 0) issues.push({ severity: "error", message: "Add a Start node. Every Agentflow needs exactly one." });
  if (starts.length > 1) {
    for (const extra of starts.slice(1)) {
      issues.push({ nodeId: extra.id, severity: "error", message: "Only one Start node is allowed. Remove this one." });
    }
  }

  for (const edge of edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) {
      issues.push({ severity: "error", message: "A connection points to a node that is no longer on the canvas." });
    } else if (edge.source === edge.target) {
      issues.push({ nodeId: edge.source, severity: "error", message: "A node cannot connect to itself." });
    } else if (parentOf(nodeById.get(edge.source)!) !== parentOf(nodeById.get(edge.target)!)) {
      issues.push({ nodeId: edge.target, severity: "error", message: "Connections cannot cross the edge of an Iteration. Connect to the Iteration node itself instead." });
    }
  }

  const declaredState = new Set(starts[0] ? keyValueList(nodeConfig(starts[0]).flowState).map((item) => item.key) : []);

  // Reachability from Start. Nodes inside a reachable Iteration are reachable too.
  const reachable = new Set<string>();
  const queue = starts[0] ? [starts[0].id] : [];
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const edge of outgoingEdges(edges, id)) queue.push(edge.target);
    for (const child of iterationEntries(flow, id)) queue.push(child.id);
    // A Loop runs its target again, so a node only a Loop jumps to is still reachable.
    const node = nodeById.get(id);
    const target = node && canonicalNodeKind(node) === "loop" ? nodeConfig(node).loopBackTo : undefined;
    if (typeof target === "string" && ids.has(target)) queue.push(target);
  }

  for (const node of nodes) {
    const kind = canonicalNodeKind(node);
    const config = nodeConfig(node);
    const name = label(node);

    if (!SUPPORTED_NODE_KINDS.includes(kind as NodeKind)) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: this node type is not supported yet.` });
      continue;
    }
    if (ANNOTATION_KINDS.has(kind)) continue;

    const parentId = parentOf(node);
    if (parentId) {
      const parent = nodeById.get(parentId);
      if (!parent || canonicalNodeKind(parent) !== "iteration") {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: nodes can only be placed inside an Iteration.` });
      } else if (kind === "iteration") {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: an Iteration cannot sit inside another Iteration.` });
      } else if (kind === "start") {
        issues.push({ nodeId: node.id, severity: "error", message: "The Start node cannot sit inside an Iteration." });
      }
    }

    if (starts[0] && !reachable.has(node.id)) {
      issues.push({ nodeId: node.id, severity: "warning", message: `${name} is not connected to the Start node and will never run.` });
    }

    if (kind === "start" && config.inputType === "form") {
      for (const message of formDefinitionIssues({ title: "", description: "", fields: formFields(config.formFields) })) issues.push({ nodeId: node.id, severity: "error", message });
    }

    if (kind === "start" && outgoingEdges(edges, node.id).length === 0) {
      issues.push({ nodeId: node.id, severity: "error", message: "Connect the Start node to the next step." });
    }

    if ((kind === "agent" || kind === "llm" || kind === "conditionAgent") && !String(config.model ?? "").trim()) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: choose a model.` });
    }
    if (options.requireCredentials && (kind === "agent" || kind === "llm" || kind === "conditionAgent") && !String(config.credentialId ?? "").trim()) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: select your own model API key. Add one in Credentials first.` });
    }

    if (kind === "directReply" && !String(config.message ?? "").trim()) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: write a reply message.` });
    }

    if (kind === "retriever" && (!Array.isArray(config.storeIds) || config.storeIds.length === 0)) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: select a document store.` });
    }
    if (kind === "tool" && !String(config.toolId ?? "").trim()) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: select a tool.` });
    }
    if (kind === "http" && !String(config.url ?? "").trim()) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: enter an HTTPS URL.` });
    }
    if (kind === "conditionAgent" && (!Array.isArray(config.scenarios) || !config.scenarios.some((item) => typeof item === "string" && item.trim()))) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: add at least one scenario.` });
    }
    if (kind === "loop") {
      if (typeof config.loopBackTo !== "string" || !ids.has(config.loopBackTo) || config.loopBackTo === node.id) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: choose an earlier node to loop back to.` });
      }
      if (typeof config.maxLoopCount !== "number" || !Number.isInteger(config.maxLoopCount) || config.maxLoopCount < 1 || config.maxLoopCount > 10) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: loop count must be 1 to 10.` });
      }
    }
    if (kind === "loop" && typeof config.loopBackTo === "string" && ids.has(config.loopBackTo) && parentOf(nodeById.get(config.loopBackTo)!) !== parentId) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: a Loop can only jump to a node in the same Iteration scope.` });
    }
    if (kind === "iteration") {
      if (!String(config.arrayInput ?? "").trim()) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: set the array to iterate over.` });
      }
      const entries = iterationEntries(flow, node.id);
      if (entries.length === 0) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: drag at least one node inside the Iteration.` });
      } else if (entries.length > 1) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: connect the nodes inside the Iteration into one path with a single first step.` });
      }
    }
    if (kind === "llm" && Array.isArray(config.structuredOutput) && config.structuredOutput.length && structuredFields(config.structuredOutput).length !== config.structuredOutput.length) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: every structured output key must start with a letter and use letters, digits or underscores.` });
    }

    if (kind === "executeFlow" && !String(config.flowId ?? "").trim()) {
      issues.push({ nodeId: node.id, severity: "error", message: `${name}: select a flow to execute.` });
    }

    if (kind === "customFunction") {
      if (!String(config.code ?? "").trim()) issues.push({ nodeId: node.id, severity: "error", message: `${name}: write the function code.` });
      for (const item of keyValueList(config.inputVariables)) {
        if (!CODE_VARIABLE_NAME.test(item.key) || RESERVED_CODE_VARIABLES.has(item.key)) {
          issues.push({ nodeId: node.id, severity: "error", message: `${name}: input variable "${item.key}" must be a JavaScript name other than input, vars, flow or iteration.` });
        }
      }
    }

    if (kind === "humanInput") {
      if (parentId) issues.push({ nodeId: node.id, severity: "error", message: `${name}: Human Input cannot sit inside an Iteration.` });
      if (!outgoingEdges(edges, node.id).some((edge) => edge.sourceHandle === PROCEED_HANDLE)) {
        issues.push({ nodeId: node.id, severity: "warning", message: `${name}: nothing is connected to Proceed, so the run ends after approval.` });
      }
    }

    if (kind === "agent" && Array.isArray(config.approvalToolIds) && config.approvalToolIds.length) {
      const selected = new Set(Array.isArray(config.toolIds) ? config.toolIds : []);
      if (config.approvalToolIds.some((id) => !selected.has(id))) {
        issues.push({ nodeId: node.id, severity: "warning", message: `${name}: a tool marked as needing approval is not selected, so it is ignored.` });
      }
      if (parentId) issues.push({ nodeId: node.id, severity: "error", message: `${name}: an Agent with tools that need approval cannot sit inside an Iteration.` });
    }

    if (kind === "condition") {
      const rules = conditionRules(config);
      if (rules.length === 0) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: add at least one condition.` });
      }
      rules.forEach((rule, index) => {
        if (!UNARY_OPERATIONS.has(rule.operation) && !rule.value2.trim() && rule.type !== "boolean") {
          issues.push({ nodeId: node.id, severity: "warning", message: `${name}: condition ${index + 1} compares against an empty value.` });
        }
        if (rule.operation === "regex") {
          try {
            new RegExp(rule.value2);
          } catch {
            issues.push({ nodeId: node.id, severity: "error", message: `${name}: condition ${index + 1} has an invalid regular expression.` });
          }
        }
      });
      if (outgoingEdges(edges, node.id).length === 0) {
        issues.push({ nodeId: node.id, severity: "warning", message: `${name}: no branch is connected, so the run ends here.` });
      }
    }

    for (const update of keyValueList(config.updateFlowState)) {
      if (!declaredState.has(update.key)) {
        issues.push({ nodeId: node.id, severity: "error", message: `${name}: flow state key "${update.key}" must be declared on the Start node first.` });
      }
    }
  }

  return issues;
}

export const VARIABLE_SUGGESTIONS: { token: string; description: string }[] = [
  { token: "{{ question }}", description: "The user's message" },
  { token: "{{ input }}", description: "Output of the previous node" },
  { token: "{{ chat_history }}", description: "Conversation so far" },
  { token: "{{ current_date_time }}", description: "Server time" },
  { token: "{{ $flow.sessionId }}", description: "Memory session ID" },
  { token: "{{ $flow.chatId }}", description: "Conversation ID" },
];

/** Extra chips offered to nodes placed inside an Iteration. */
export const ITERATION_VARIABLES: { token: string; description: string }[] = [
  { token: "{{ $iteration }}", description: "Current item" },
  { token: "{{ $iteration.index }}", description: "Current item position, from 0" },
];
