import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { FlowDefinitionSchema, type FlowRecord } from "@/lib/agentflow/types";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

export const flowInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  flowData: FlowDefinitionSchema,
});

let flowIndexes: Promise<void> | undefined;

async function flowCollection() {
  const db = await getDatabase();
  const collection = db.collection<FlowRecord>("flows");
  flowIndexes ??= Promise.all([
    collection.createIndex({ workspaceId: 1, updatedAt: -1 }),
    collection.createIndex({ id: 1, workspaceId: 1 }, { unique: true }),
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

export async function getPublicFlow(flowId: string): Promise<FlowRecord | null> {
  return (await flowCollection()).findOne({ id: flowId });
}

export async function createFlow(
  workspaceId: string,
  input: z.infer<typeof flowInputSchema>,
): Promise<FlowRecord> {
  const now = new Date();
  const flow: FlowRecord = {
    id: randomUUID(),
    workspaceId,
    name: input.name,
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
    { $set: { name: input.name, flowData: input.flowData, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError("Flow not found", 404);
  return result;
}

export async function deleteFlow(workspaceId: string, flowId: string): Promise<void> {
  const result = await (await flowCollection()).deleteOne({ workspaceId, id: flowId });
  if (result.deletedCount === 0) throw new AppError("Flow not found", 404);
}
