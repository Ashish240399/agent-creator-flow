import "server-only";

import { randomUUID } from "node:crypto";
import { BUILT_IN_TEMPLATES } from "@/lib/agentflow/templates/index";
import { normalizeDescription, normalizeUsecases, summarizeTemplate, templateFlowData, templateInputSchema, templateNodeCount, type FlowTemplate, type FlowTemplateSummary } from "@/lib/agentflow/templates";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { AppError } from "@/lib/server/errors";
import { getFlow } from "@/lib/server/flows";
import { getDatabase } from "@/lib/server/mongo";

type CustomTemplateRecord = {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  usecases: string[];
  flowData: FlowDefinition;
  nodeCount: number;
  createdAt: Date;
};

let templateIndexes: Promise<void> | undefined;

async function templateCollection() {
  const db = await getDatabase();
  const collection = db.collection<CustomTemplateRecord>("custom_templates");
  templateIndexes ??= Promise.all([
    collection.createIndex({ workspaceId: 1, createdAt: -1 }),
    collection.createIndex({ id: 1, workspaceId: 1 }, { unique: true }),
  ]).then(() => undefined);
  await templateIndexes;
  return collection;
}

function toTemplate(record: CustomTemplateRecord): FlowTemplate {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    usecases: record.usecases,
    builtIn: false,
    flowData: record.flowData,
    createdAt: new Date(record.createdAt).toISOString(),
  };
}

/** The built-in patterns, and the workspace's own templates newest first, without their graphs. */
export async function listTemplates(workspaceId: string): Promise<{ builtIn: FlowTemplateSummary[]; custom: FlowTemplateSummary[] }> {
  const records = await (await templateCollection()).find({ workspaceId }, { projection: { _id: 0, flowData: 0 } }).sort({ createdAt: -1 }).limit(500).toArray();
  return {
    builtIn: BUILT_IN_TEMPLATES.map(summarizeTemplate),
    custom: records.map((record) => ({
      id: record.id, name: record.name, description: record.description, usecases: record.usecases, builtIn: false,
      nodeCount: record.nodeCount ?? 0, createdAt: new Date(record.createdAt).toISOString(),
    })),
  };
}

/** One template with its graph: a built-in, or one of the workspace's own. */
export async function getTemplate(workspaceId: string, templateId: string): Promise<FlowTemplate> {
  const builtIn = BUILT_IN_TEMPLATES.find((template) => template.id === templateId);
  if (builtIn) return structuredClone(builtIn);
  const record = await (await templateCollection()).findOne({ workspaceId, id: templateId }, { projection: { _id: 0 } });
  if (!record) throw new AppError("Template not found", 404);
  return toTemplate(record);
}

/** Saves a copy of one of the workspace's flows as a template, without credentials or deployment settings. */
export async function createTemplate(workspaceId: string, input: unknown): Promise<FlowTemplate> {
  const parsed = templateInputSchema.parse(input);
  const flow = await getFlow(workspaceId, parsed.flowId);
  if (!flow) throw new AppError("Flow not found", 404);
  // Use template always makes an Agentflow; assistants open in their own builder.
  if (flow.kind === "assistant") throw new AppError("Only Agentflows can be saved as templates", 400);
  const flowData = templateFlowData(flow.flowData);
  const record: CustomTemplateRecord = {
    id: randomUUID(),
    workspaceId,
    name: parsed.name.replace(/\s+/g, " "),
    description: normalizeDescription(parsed.description),
    usecases: normalizeUsecases(parsed.usecases),
    flowData,
    nodeCount: templateNodeCount(flowData),
    createdAt: new Date(),
  };
  await (await templateCollection()).insertOne(record);
  return toTemplate(record);
}

/** Deletes one of the workspace's own templates. Built-ins are not stored, so they are never found here. */
export async function deleteTemplate(workspaceId: string, templateId: string): Promise<void> {
  const result = await (await templateCollection()).deleteOne({ workspaceId, id: templateId });
  if (result.deletedCount === 0) throw new AppError("Template not found", 404);
}
