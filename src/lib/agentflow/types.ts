import { z } from "zod";

export const FlowNodeSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.string().optional(),
  position: z.object({ x: z.number(), y: z.number() }),
  /** Set on nodes placed inside an Iteration container. */
  parentId: z.string().min(1).max(120).optional(),
  width: z.number().positive().max(10_000).optional(),
  height: z.number().positive().max(10_000).optional(),
  data: z.record(z.string(), z.unknown()),
});

export const FlowEdgeSchema = z.object({
  id: z.string().min(1).max(160).optional(),
  source: z.string().min(1).max(120),
  sourceHandle: z.string().nullable().optional(),
  target: z.string().min(1).max(120),
  targetHandle: z.string().nullable().optional(),
  type: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const FlowDefinitionSchema = z.object({
  nodes: z.array(FlowNodeSchema).max(250),
  edges: z.array(FlowEdgeSchema).max(1000),
  viewport: z
    .object({ x: z.number(), y: z.number(), zoom: z.number().positive() })
    .optional(),
});

export type FlowNode = z.infer<typeof FlowNodeSchema>;
export type FlowEdge = z.infer<typeof FlowEdgeSchema>;
export type FlowDefinition = z.infer<typeof FlowDefinitionSchema>;

export type FlowRecord = {
  id: string;
  workspaceId: string;
  name: string;
  /** "assistant" flows are made in the Assistant builder: a Start node and one Agent. */
  kind?: "agentflow" | "assistant";
  description?: string;
  /** Labels for grouping in the Flows list; see src/lib/agentflow/flow-categories.ts. */
  categories?: string[];
  flowData: FlowDefinition;
  /** Deployment settings; see src/lib/agentflow/flow-config.ts. */
  config?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
};
