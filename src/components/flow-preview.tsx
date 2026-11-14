"use client";

import { Background, ReactFlow, type Edge } from "@xyflow/react";
import { useMemo } from "react";
import { FlowNode, type CanvasNode } from "@/components/flow-nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";

const nodeTypes = { agentFlowNode: FlowNode };

/** A read-only canvas: nothing can be moved, connected or selected. */
export function FlowPreview({ flowData }: { flowData: FlowDefinition }) {
  const nodes = useMemo(() => flowData.nodes.map((node) => ({ ...node, type: "agentFlowNode", draggable: false, selectable: false, connectable: false })) as CanvasNode[], [flowData]);
  const edges = useMemo(() => flowData.edges.map((edge, index) => ({ ...edge, id: edge.id ?? `edge-${index}`, type: edge.type ?? "smoothstep" })) as Edge[], [flowData]);
  return <div aria-label="Template preview" className="flow-canvas size-full bg-canvas" role="img">
    <ReactFlow
      edges={edges}
      edgesFocusable={false}
      elementsSelectable={false}
      fitView
      fitViewOptions={{ padding: 0.15 }}
      maxZoom={1.2}
      minZoom={0.2}
      nodes={nodes}
      nodesConnectable={false}
      nodesDraggable={false}
      nodesFocusable={false}
      nodeTypes={nodeTypes}
      className="flow-canvas__inner size-full bg-canvas"
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} size={1} />
    </ReactFlow>
  </div>;
}
