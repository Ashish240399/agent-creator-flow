"use client";

import { Handle, NodeResizer, Position, useUpdateNodeInternals, type Node, type NodeProps } from "@xyflow/react";
import { useEffect } from "react";
import {
  PROCEED_HANDLE,
  REJECT_HANDLE,
  conditionHandle,
  conditionRules,
  ELSE_HANDLE,
  OPERATION_LABELS,
  UNARY_OPERATIONS,
  usesLegacyConditionHandles,
  type NodeKind,
} from "@/lib/agentflow/nodes";
import { cn } from "@/lib/utils";

export type { NodeKind };

export type NodeRunStatus = "INPROGRESS" | "FINISHED" | "ERROR" | "STOPPED" | "TERMINATED" | "TIMEOUT" | "WAITING";

export type FlowNodeData = {
  nodeType: NodeKind;
  label: string;
  config: Record<string, unknown>;
  status?: NodeRunStatus;
  hasIssue?: boolean;
};

export type CanvasNode = Node<FlowNodeData, "agentFlowNode">;

export const nodeMetadata: Record<NodeKind, { tag: string; eyebrow: string; helper: string; title: string }> = {
  start: { tag: "IN", eyebrow: "ENTRY POINT", helper: "Receives a message", title: "Start" },
  agent: { tag: "AI", eyebrow: "AGENT", helper: "Reasons and responds", title: "Agent" },
  llm: { tag: "LM", eyebrow: "LANGUAGE MODEL", helper: "Generates a response", title: "LLM" },
  condition: { tag: "IF", eyebrow: "BRANCH", helper: "Routes by a condition", title: "Condition" },
  directReply: { tag: "↗", eyebrow: "RESPONSE", helper: "Returns a fixed message", title: "Direct Reply" },
  customFunction: { tag: "ƒ", eyebrow: "CODE", helper: "Runs JavaScript in a sandbox", title: "Custom Function" },
  retriever: { tag: "KB", eyebrow: "KNOWLEDGE", helper: "Searches document stores", title: "Retriever" },
  tool: { tag: "TL", eyebrow: "TOOL", helper: "Runs a selected action", title: "Tool" },
  http: { tag: "↔", eyebrow: "HTTP", helper: "Calls an HTTPS endpoint", title: "HTTP" },
  conditionAgent: { tag: "AI", eyebrow: "MODEL BRANCH", helper: "Chooses a scenario", title: "Condition Agent" },
  loop: { tag: "↺", eyebrow: "LOOP", helper: "Repeats bounded steps", title: "Loop" },
  executeFlow: { tag: "↗", eyebrow: "SUBFLOW", helper: "Runs another flow", title: "Execute Flow" },
  iteration: { tag: "[]", eyebrow: "ITERATION", helper: "Runs its children for each item", title: "Iteration" },
  humanInput: { tag: "✋", eyebrow: "HUMAN IN THE LOOP", helper: "Pauses until a person decides", title: "Human Input" },
  stickyNote: { tag: "✎", eyebrow: "NOTE", helper: "Canvas note, never runs", title: "Sticky Note" },
};

const nodeAccentClasses: Record<NodeKind, string> = {
  start: "flow-node--start",
  agent: "flow-node--agent",
  llm: "flow-node--llm",
  condition: "flow-node--condition",
  directReply: "flow-node--directReply",
  customFunction: "flow-node--customFunction",
  retriever: "flow-node--retriever",
  tool: "flow-node--tool",
  http: "flow-node--http",
  conditionAgent: "flow-node--condition",
  loop: "flow-node--loop",
  executeFlow: "flow-node--executeFlow",
  iteration: "flow-node--iteration",
  humanInput: "flow-node--humanInput",
  stickyNote: "flow-node--stickyNote",
};

export const nodeIconClasses: Record<NodeKind, string> = {
  start: "bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300",
  agent: "bg-violet-500/10 text-violet-700 ring-1 ring-violet-500/20 dark:text-violet-300",
  llm: "bg-blue-500/10 text-blue-700 ring-1 ring-blue-500/20 dark:text-blue-300",
  condition: "bg-amber-500/10 text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-300",
  directReply: "bg-rose-500/10 text-rose-700 ring-1 ring-rose-500/20 dark:text-rose-300",
  customFunction: "bg-slate-500/10 text-slate-700 ring-1 ring-slate-500/20 dark:text-slate-300",
  retriever: "bg-cyan-500/10 text-cyan-700 ring-1 ring-cyan-500/20 dark:text-cyan-300",
  tool: "bg-orange-500/10 text-orange-700 ring-1 ring-orange-500/20 dark:text-orange-300",
  http: "bg-teal-500/10 text-teal-700 ring-1 ring-teal-500/20 dark:text-teal-300",
  conditionAgent: "bg-amber-500/10 text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-300",
  loop: "bg-indigo-500/10 text-indigo-700 ring-1 ring-indigo-500/20 dark:text-indigo-300",
  executeFlow: "bg-purple-500/10 text-purple-700 ring-1 ring-purple-500/20 dark:text-purple-300",
  iteration: "bg-sky-500/10 text-sky-700 ring-1 ring-sky-500/20 dark:text-sky-300",
  humanInput: "bg-pink-500/10 text-pink-700 ring-1 ring-pink-500/20 dark:text-pink-300",
  stickyNote: "bg-yellow-500/15 text-yellow-800 ring-1 ring-yellow-500/25 dark:text-yellow-200",
};

export const statusDotClasses: Record<NodeRunStatus, string> = {
  INPROGRESS: "animate-pulse bg-primary",
  FINISHED: "bg-emerald-500",
  ERROR: "bg-destructive",
  STOPPED: "bg-muted-foreground",
  TERMINATED: "bg-muted-foreground",
  TIMEOUT: "bg-amber-500",
  WAITING: "animate-pulse bg-pink-500",
};

function summaryFor(data: FlowNodeData): string {
  const { nodeType, config } = data;
  if (nodeType === "agent" || nodeType === "llm") {
    const model = typeof config.model === "string" ? config.model : "gpt-6-luna";
    const tools = Array.isArray(config.toolIds) ? config.toolIds.length : 0;
    const stores = Array.isArray(config.storeIds) ? config.storeIds.length : 0;
    const extras = [tools && `${tools} tool${tools === 1 ? "" : "s"}`, stores && `${stores} store${stores === 1 ? "" : "s"}`, nodeType === "llm" && Array.isArray(config.structuredOutput) && config.structuredOutput.length && "JSON"].filter(Boolean);
    return extras.length ? `${model} · ${extras.join(" · ")}` : model;
  }
  if (nodeType === "http") {
    const url = typeof config.url === "string" && config.url ? config.url : "Set a URL";
    return `${String(config.method ?? "GET")} ${url}`;
  }
  if (nodeType === "directReply") {
    const message = typeof config.message === "string" && config.message ? config.message : "Add a reply message";
    return message.length > 38 ? `${message.slice(0, 38)}…` : message;
  }
  if (nodeType === "start") {
    const keys = Array.isArray(config.flowState) ? config.flowState.length : 0;
    const fields = Array.isArray(config.formFields) ? config.formFields.length : 0;
    const input = config.inputType === "form" ? `Form · ${fields} field${fields === 1 ? "" : "s"}` : "Chat input";
    return keys ? `${input} · ${keys} state key${keys === 1 ? "" : "s"}` : input;
  }
  return nodeMetadata[nodeType].helper;
}

type Branch = { id: string; label: string; detail?: string; tone: "match" | "else" };

function branchesFor(config: Record<string, unknown>): Branch[] {
  if (usesLegacyConditionHandles(config)) {
    return [
      { id: "true", label: "true", tone: "match" },
      { id: "false", label: "false", tone: "else" },
    ];
  }
  const rules = conditionRules(config);
  return [
    ...rules.map((rule, index) => ({
      id: conditionHandle(index),
      label: String(index + 1),
      detail: `${OPERATION_LABELS[rule.operation]}${UNARY_OPERATIONS.has(rule.operation) ? "" : ` “${rule.value2 || "…"}”`}`,
      tone: "match" as const,
    })),
    { id: ELSE_HANDLE, label: "else", tone: "else" as const },
  ];
}

function StickyNoteNode({ data, selected }: Pick<NodeProps<CanvasNode>, "data" | "selected">) {
  const text = typeof data.config.text === "string" && data.config.text.trim() ? data.config.text : "Select this note and write in its settings.";
  return (
    <article className={cn("flow-node flow-node--stickyNote max-w-64 px-3.5 py-3 text-xs leading-relaxed whitespace-pre-wrap", selected && "is-selected")}>
      <span className="mb-1 block text-[9px] font-semibold tracking-[0.08em] text-yellow-900/70 dark:text-yellow-100/70">{data.label.toUpperCase()}</span>
      {text}
    </article>
  );
}

function IterationNode({ data, selected }: Pick<NodeProps<CanvasNode>, "data" | "selected">) {
  const meta = nodeMetadata.iteration;
  return (
    <div className={cn("flow-node flow-node--iteration size-full", selected && "is-selected", data.hasIssue && "ring-2 ring-destructive/50")}>
      <NodeResizer isVisible={selected} lineClassName="!border-primary/40" minHeight={200} minWidth={320} />
      <Handle type="target" position={Position.Left} id="input" />
      <div className="flex items-center gap-2 px-3.5 pt-3">
        <span className={cn("grid size-6 place-items-center rounded-md text-[9px] font-extrabold", nodeIconClasses.iteration)}>{meta.tag}</span>
        <span className="text-[9px] font-semibold tracking-[0.08em] text-muted-foreground">{meta.eyebrow}</span>
        <span className="text-sm font-semibold text-card-foreground">{data.label}</span>
        {data.status && <span className={cn("ml-auto size-2 rounded-full", statusDotClasses[data.status])} title={data.status} />}
      </div>
      <p className="px-3.5 pt-1 text-[10px] text-muted-foreground">
        For each item in <code className="font-mono">{String(data.config.arrayInput ?? "[]").slice(0, 48)}</code>. Drag nodes inside; read the item with <code className="font-mono">{"{{ $iteration }}"}</code>.
      </p>
      <Handle type="source" position={Position.Right} id="output" />
      {data.status === "INPROGRESS" && <div className="flow-node__progress" />}
    </div>
  );
}

export function FlowNode(props: NodeProps<CanvasNode>) {
  if (props.data.nodeType === "stickyNote") return <StickyNoteNode data={props.data} selected={props.selected} />;
  if (props.data.nodeType === "iteration") return <IterationNode data={props.data} selected={props.selected} />;
  return <StepNode {...props} />;
}

function StepNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const meta = nodeMetadata[data.nodeType];
  const updateNodeInternals = useUpdateNodeInternals();
  const branches = data.nodeType === "condition" ? branchesFor(data.config) : data.nodeType === "conditionAgent" ? [
    ...(Array.isArray(data.config.scenarios) ? data.config.scenarios : []).map((scenario, index) => ({ id: conditionHandle(index), label: String(index + 1), detail: String(scenario), tone: "match" as const })),
    { id: ELSE_HANDLE, label: "else", tone: "else" as const },
  ] : data.nodeType === "humanInput" ? [
    { id: PROCEED_HANDLE, label: typeof data.config.proceedLabel === "string" && data.config.proceedLabel.trim() ? data.config.proceedLabel : "Proceed", tone: "match" as const },
    { id: REJECT_HANDLE, label: typeof data.config.rejectLabel === "string" && data.config.rejectLabel.trim() ? data.config.rejectLabel : "Reject", tone: "else" as const },
  ] : [];
  const branchKey = branches.map((branch) => branch.id).join("|");

  // Handles are measured once; re-measure when conditions are added or removed.
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, branchKey, updateNodeInternals]);

  return (
    <article
      className={cn(
        "flow-node px-3.5 pt-3.25 pb-3.5",
        nodeAccentClasses[data.nodeType],
        selected && "is-selected",
        data.hasIssue && "ring-2 ring-destructive/50",
      )}
    >
      {data.nodeType !== "start" && <Handle type="target" position={Position.Left} id="input" />}
      <div className="flex items-center gap-2">
        <span className={cn("grid size-6 place-items-center rounded-md text-[9px] font-extrabold", nodeIconClasses[data.nodeType])}>
          {meta.tag}
        </span>
        <span className="text-[9px] font-semibold tracking-[0.08em] text-muted-foreground">{meta.eyebrow}</span>
        {data.status && <span className={cn("ml-auto size-2 rounded-full", statusDotClasses[data.status])} title={data.status} />}
      </div>
      <div className="mt-3 text-sm leading-snug font-semibold text-card-foreground">{data.label}</div>

      {(data.nodeType === "condition" || data.nodeType === "conditionAgent" || data.nodeType === "humanInput") ? (
        <div className="mt-2 grid gap-1">
          {branches.map((branch) => (
            <div className="relative flex h-5 items-center justify-end gap-1.5 text-[10px]" key={branch.id}>
              {branch.detail && <span className="min-w-0 truncate text-muted-foreground">{branch.detail}</span>}
              <span
                className={cn(
                  "shrink-0 rounded px-1 font-semibold",
                  branch.tone === "match" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground",
                )}
              >
                {branch.label}
              </span>
              <Handle
                className={cn("flow-node__branch-handle", branch.tone === "else" && "flow-node__branch-handle--else")}
                id={branch.id}
                position={Position.Right}
                style={{ top: "50%", right: -19 }}
                type="source"
              />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="mt-1 truncate text-xs text-muted-foreground">{summaryFor(data)}</div>
          <Handle type="source" position={Position.Right} id="output" />
        </>
      )}
      {data.status === "INPROGRESS" && <div className="flow-node__progress" />}
    </article>
  );
}
