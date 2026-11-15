import "server-only";
import { checkFlowQuota } from "@/lib/server/billing";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { flowConfigSchema, readFlowConfig, type FlowConfig } from "@/lib/agentflow/flow-config";
import { MAX_CATEGORIES, MAX_CATEGORY_LENGTH, normalizeCategories } from "@/lib/agentflow/flow-categories";
import { clampFlowName, copyName, MAX_FLOW_NAME_LENGTH } from "@/lib/agentflow/flow-transfer";
import { FlowDefinitionSchema, type FlowRecord } from "@/lib/agentflow/types";
import { ANALYTICS_PROVIDERS, CREDENTIAL_TYPES } from "@/lib/agentflow/credential-types";
import { apiKeyExists } from "@/lib/server/api-keys";
import { credentialProviderOf } from "@/lib/server/workspace-resources";
import { deleteConversations } from "@/lib/server/chat-messages";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

export const flowInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  flowData: FlowDefinitionSchema,
  kind: z.enum(["agentflow", "assistant"]).optional(),
  description: z.string().trim().max(500).optional(),
  categories: z.array(z.string().max(200)).max(50).optional(),
});

let flowIndexes: Promise<void> | undefined;

async function flowCollection() {
  const db = await getDatabase();
  const collection = db.collection<FlowRecord>("flows");
  flowIndexes ??= Promise.all([
    collection.createIndex({ workspaceId: 1, updatedAt: -1 }),
    collection.createIndex({ id: 1, workspaceId: 1 }, { unique: true }),
    collection.createIndex({ id: 1 }),
    collection.createIndex({ workspaceId: 1, categories: 1 }),
  ]).then(() => undefined);
  await flowIndexes;
  return collection;
}

export async function listFlows(workspaceId: string): Promise<FlowRecord[]> {
  return flowCollection().then((collection) =>
    collection.find({ workspaceId }).sort({ updatedAt: -1 }).toArray(),
  );
}

export async function getFlow(workspaceId: string, flowId: string): Promise<FlowRecord | null> {
  return (await flowCollection()).findOne({ workspaceId, id: flowId });
}

export async function createFlow(
  workspaceId: string,
  input: z.infer<typeof flowInputSchema>,
): Promise<FlowRecord> {
  // Every new flow comes through here (new, import, duplicate, template, assistant), so the plan's limit holds.
  await checkFlowQuota(workspaceId);
  const now = new Date();
  const flow: FlowRecord = {
    id: randomUUID(),
    workspaceId,
    name: input.name,
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.categories?.length ? { categories: normalizeCategories(input.categories) } : {}),
    flowData: input.flowData,
    createdAt: now,
    updatedAt: now,
  };
  await (await flowCollection()).insertOne(flow);
  return flow;
}

export async function updateFlow(
  workspaceId: string,
  flowId: string,
  input: z.infer<typeof flowInputSchema>,
): Promise<FlowRecord> {
  const collection = await flowCollection();
  const result = await collection.findOneAndUpdate(
    { workspaceId, id: flowId },
    // The canvas does not send kind or description, so they keep their stored values.
    { $set: { name: input.name, flowData: input.flowData, updatedAt: new Date(), ...(input.kind ? { kind: input.kind } : {}), ...(input.description !== undefined ? { description: input.description } : {}), ...(input.categories !== undefined ? { categories: normalizeCategories(input.categories) } : {}) } },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError("Flow not found", 404);
  return result;
}

export const flowRenameSchema = z.object({ name: z.string().trim().min(1).max(MAX_FLOW_NAME_LENGTH) });

/** What the Flows list may change on a flow: its name, its categories, or both. */
export const flowPatchSchema = z.object({
  name: z.string().trim().min(1).max(MAX_FLOW_NAME_LENGTH).optional(),
  categories: z.array(z.string().max(MAX_CATEGORY_LENGTH * 4)).max(MAX_CATEGORIES * 5).optional(),
}).refine((value) => value.name !== undefined || value.categories !== undefined, { message: "Send a name or categories" });

/** Changes only the name and categories, so an edit from the Flows list cannot overwrite canvas edits. */
export async function patchFlow(workspaceId: string, flowId: string, input: unknown): Promise<FlowRecord> {
  const { name, categories } = flowPatchSchema.parse(input);
  const set: Partial<FlowRecord> = { updatedAt: new Date() };
  if (name !== undefined) set.name = clampFlowName(name);
  if (categories !== undefined) set.categories = normalizeCategories(categories);
  const result = await (await flowCollection()).findOneAndUpdate({ workspaceId, id: flowId }, { $set: set }, { returnDocument: "after" });
  if (!result) throw new AppError("Flow not found", 404);
  return result;
}

/** Changes only the name. */
export async function renameFlow(workspaceId: string, flowId: string, input: unknown): Promise<FlowRecord> {
  return patchFlow(workspaceId, flowId, flowRenameSchema.parse(input));
}

/**
 * Copies a flow's graph, kind and description into a new flow named "<name> (copy)".
 * Deployment settings (API key, domains, rate limit, public) are not copied:
 * the copy starts private, as every new flow does.
 */
export async function duplicateFlow(workspaceId: string, flowId: string): Promise<FlowRecord> {
  const source = await getFlow(workspaceId, flowId);
  if (!source) throw new AppError("Flow not found", 404);
  const names = (await (await flowCollection()).find({ workspaceId }, { projection: { _id: 0, name: 1 } }).toArray()).map((flow) => flow.name);
  return createFlow(workspaceId, {
    name: copyName(source.name, names),
    flowData: structuredClone(source.flowData),
    ...(source.kind ? { kind: source.kind } : {}),
    ...(source.description !== undefined ? { description: source.description } : {}),
    ...(source.categories?.length ? { categories: [...source.categories] } : {}),
  });
}

export async function deleteFlow(workspaceId: string, flowId: string): Promise<void> {
  const result = await (await flowCollection()).deleteOne({ workspaceId, id: flowId });
  if (result.deletedCount === 0) throw new AppError("Flow not found", 404);
  // Its conversations and ratings go too: without the flow, no screen can reach them.
  await deleteConversations(workspaceId, flowId);
}

/** Looks a flow up by ID alone, for callers authenticated by API key or calling a public flow. */
export async function getFlowById(flowId: string): Promise<FlowRecord | null> {
  return (await flowCollection()).findOne({ id: flowId });
}

export async function getFlowConfig(workspaceId: string, flowId: string): Promise<FlowConfig> {
  const flow = await getFlow(workspaceId, flowId);
  if (!flow) throw new AppError("Flow not found", 404);
  return readFlowConfig(flow.config);
}

export async function updateFlowConfig(workspaceId: string, flowId: string, input: unknown): Promise<FlowConfig> {
  const config = flowConfigSchema.parse(input);
  if (config.apiKeyId && !await apiKeyExists(workspaceId, config.apiKeyId)) throw new AppError("The selected API key no longer exists", 400);
  for (const provider of ANALYTICS_PROVIDERS) {
    const settings = config.analytics[provider];
    if (!settings.enabled) continue;
    const label = CREDENTIAL_TYPES[provider].label;
    if (!settings.credentialId) throw new AppError(`Choose a ${label} credential, or turn ${label} off`, 400);
    if (await credentialProviderOf(workspaceId, settings.credentialId) !== provider) throw new AppError(`The selected ${label} credential no longer exists`, 400);
  }
  const result = await (await flowCollection()).findOneAndUpdate(
    { workspaceId, id: flowId },
    { $set: { config, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError("Flow not found", 404);
  return readFlowConfig(result.config);
}
