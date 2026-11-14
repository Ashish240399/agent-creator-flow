import "server-only";

import { randomUUID } from "node:crypto";
import { BUILT_IN_TEMPLATES } from "@/lib/agentflow/templates/index";
import { normalizeUsecases, templateFlowData, templateInputSchema, type FlowTemplate } from "@/lib/agentflow/templates";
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

/** The built-in patterns, and the workspace's own templates newest first. */
export async function listTemplates(workspaceId: string): Promise<{ builtIn: FlowTemplate[]; custom: FlowTemplate[] }> {
  const records = await (await templateCollection()).find({ workspaceId }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(500).toArray();
  return { builtIn: structuredClone(BUILT_IN_TEMPLATES), custom: records.map(toTemplate) };
}

/** Saves a copy of one of the workspace's flows as a template, without credentials or deployment settings. */
export async function createTemplate(workspaceId: string, input: unknown): Promise<FlowTemplate> {
  const parsed = templateInputSchema.parse(input);
  const flow = await getFlow(workspaceId, parsed.flowId);
  if (!flow) throw new AppError("Flow not found", 404);
  const record: CustomTemplateRecord = {
    id: randomUUID(),
    workspaceId,
    name: parsed.name.replace(/\s+/g, " "),
    description: parsed.description ?? "",
    usecases: normalizeUsecases(parsed.usecases),
    flowData: templateFlowData(flow.flowData),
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
