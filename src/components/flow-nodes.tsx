"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

export type NodeKind =
  | "start"
  | "agent"
  | "llm"
  | "condition"
  | "directReply"
  | "customFunction";

export type FlowNodeData = {
  nodeType: NodeKind;
  label: string;
  config: Record<string, unknown>;
  status?: "INPROGRESS" | "FINISHED" | "ERROR";
};

export type CanvasNode = Node<FlowNodeData, "agentFlowNode">;

const nodeMetadata: Record<NodeKind, { tag: string; eyebrow: string; helper: string }> = {
  start: { tag: "IN", eyebrow: "ENTRY POINT", helper: "Receives a message" },
  agent: { tag: "AI", eyebrow: "AGENT", helper: "Reasons and responds" },
  llm: { tag: "LM", eyebrow: "LANGUAGE MODEL", helper: "Generates a response" },
  condition: { tag: "IF", eyebrow: "BRANCH", helper: "Routes by a condition" },
  directReply: { tag: "↗", eyebrow: "RESPONSE", helper: "Returns a fixed message" },
  customFunction: { tag: "ƒ", eyebrow: "CODE", helper: "Sandbox required" },
};

function summaryFor(data: FlowNodeData): string {
  const { nodeType, config } = data;
  if (nodeType === "agent" || nodeType === "llm") {
    return typeof config.model === "string" ? config.model : "gpt-6-luna";
  }
  if (nodeType === "directReply") {
    const message = typeof config.message === "string" ? config.message : "Add a reply message";
    return message.length > 38 ? `${message.slice(0, 38)}…` : message;
  }
  if (nodeType === "condition") {
    const operator = typeof config.operator === "string" ? config.operator : "contains";
    return `Text ${operator} “${String(config.value ?? "…")}”`;
  }
  return nodeMetadata[nodeType].helper;
}

export function FlowNode({ data, selected }: NodeProps<CanvasNode>) {
  const meta = nodeMetadata[data.nodeType];
  const status = data.status;

  return (
    <article className={`flow-node flow-node--${data.nodeType}${selected ? " is-selected" : ""}`}>
      {data.nodeType !== "start" && <Handle type="target" position={Position.Left} id="input" />}
      <div className="flow-node__topline">
        <span className="flow-node__icon">{meta.tag}</span>
        <span className="flow-node__eyebrow">{meta.eyebrow}</span>
        {status && <span className={`flow-node__status flow-node__status--${status.toLowerCase()}`} />}
      </div>
      <div className="flow-node__title">{data.label}</div>
      <div className="flow-node__summary">{summaryFor(data)}</div>
      {status === "INPROGRESS" && <div className="flow-node__progress" />}
      {data.nodeType === "condition" ? (
        <>
          <span className="flow-node__branch-label flow-node__branch-label--true">true</span>
          <span className="flow-node__branch-label flow-node__branch-label--false">false</span>
          <Handle type="source" position={Position.Right} id="true" className="flow-node__branch-handle flow-node__branch-handle--true" />
          <Handle type="source" position={Position.Right} id="false" className="flow-node__branch-handle flow-node__branch-handle--false" />
        </>
      ) : (
        <Handle type="source" position={Position.Right} id="output" />
      )}
    </article>
  );
}
