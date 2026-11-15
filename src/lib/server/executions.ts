import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentflowEvent, NodeStatus, PendingAction, ResumeCheckpoint } from "@/lib/agentflow/engine";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

/** What a paused run needs to continue later, in any process: the flow as it ran, and the engine checkpoint. */
export type ExecutionResumeData = {
  checkpoint: ResumeCheckpoint;
  flowData: FlowDefinition;
  question: string;
  /** Variable overrides the caller was allowed to send with the first request. */
  varOverrides: Record<string, string>;
  /** Answers to the Start node's form, so steps after the pause can still read them. */
  form?: Record<string, string | number | boolean>;
  chatType: "INTERNAL" | "EXTERNAL";
};

export type ExecutionRecord = {
  id: string;
  workspaceId: string;
  agentflowId: string;
  sessionId: string;
  chatId: string;
  state: NodeStatus;
  executionData: AgentflowEvent[];
  flowState: Record<string, string>;
  isPublic: boolean;
  /** The message that started the run, for the list view. */
  question?: string;
  chatType?: "INTERNAL" | "EXTERNAL";
  /** Set while the run is WAITING for human input. */
  action?: PendingAction;
  resume?: ExecutionResumeData;
  /** Set by the abort endpoint; the instance running the flow polls it and stops. */
  abortRequested?: boolean;
  createdDate: Date;
  updatedDate: Date;
  stoppedDate?: Date;
};

export type ExecutionSummary = Omit<ExecutionRecord, "executionData" | "resume" | "workspaceId"> & { stepCount: number };
export type ExecutionDetail = Omit<ExecutionRecord, "resume" | "workspaceId">;

const FINAL_STATES: NodeStatus[] = ["FINISHED", "ERROR", "STOPPED", "TERMINATED", "TIMEOUT"];

let executionIndexes: Promise<void> | undefined;

async function executionCollection() {
  const collection = (await getDatabase()).collection<ExecutionRecord>("executions");
  executionIndexes ??= Promise.all([
    collection.createIndex({ id: 1 }, { unique: true }),
    collection.createIndex({ workspaceId: 1, agentflowId: 1, createdDate: -1 }),
    collection.createIndex({ workspaceId: 1, createdDate: -1 }),
    collection.createIndex({ workspaceId: 1, sessionId: 1 }),
    collection.createIndex({ workspaceId: 1, agentflowId: 1, chatId: 1, state: 1 }),
  ]).then(() => undefined).catch((error) => { executionIndexes = undefined; throw error; });
  await executionIndexes;
  return collection;
}

export async function startExecution(input: {
  workspaceId: string;
  agentflowId: string;
  sessionId: string;
  chatId: string;
  question?: string;
  chatType?: "INTERNAL" | "EXTERNAL";
}): Promise<ExecutionRecord> {
  const now = new Date();
  const record: ExecutionRecord = {
    id: randomUUID(),
    ...input,
    question: input.question?.slice(0, 500),
    state: "INPROGRESS",
    executionData: [],
    flowState: {},
    isPublic: false,
    createdDate: now,
    updatedDate: now,
  };
  await (await executionCollection()).insertOne(record);
  return record;
}

/** Persists the run after a step. Called by the engine's checkpoint hook. */
export async function checkpointExecution(
  workspaceId: string,
  executionId: string,
  snapshot: { status: NodeStatus; executed: AgentflowEvent[]; state: Record<string, string> },
): Promise<void> {
  const now = new Date();
  const final = FINAL_STATES.includes(snapshot.status);
  const stopped = final && snapshot.status !== "FINISHED";
  await (await executionCollection()).updateOne(
    { workspaceId, id: executionId },
    {
      $set: {
        state: snapshot.status,
        executionData: snapshot.executed,
        flowState: snapshot.state,
        updatedDate: now,
        ...(stopped ? { stoppedDate: now } : {}),
      },
      // A finished run can no longer be resumed.
      ...(final ? { $unset: { resume: "", action: "" } } : {}),
    },
  );
}

export async function finishExecution(workspaceId: string, executionId: string, status: NodeStatus): Promise<void> {
  const now = new Date();
  await (await executionCollection()).updateOne(
    { workspaceId, id: executionId, state: { $in: ["INPROGRESS", "WAITING"] } },
    { $set: { state: status, updatedDate: now, ...(status !== "FINISHED" ? { stoppedDate: now } : {}) }, $unset: { resume: "", action: "" } },
  );
}

/** Marks the run WAITING and stores what it needs to continue. */
export async function pauseExecution(workspaceId: string, executionId: string, action: PendingAction, resume: ExecutionResumeData): Promise<void> {
  await (await executionCollection()).updateOne(
    { workspaceId, id: executionId },
    { $set: { state: "WAITING", action, resume, executionData: resume.checkpoint.executed, flowState: resume.checkpoint.state, updatedDate: new Date() } },
  );
}

/**
 * Takes the newest WAITING run of a chat for resuming. The state change from WAITING to INPROGRESS is atomic,
 * so two answers to the same question cannot both resume the run.
 */
export async function claimWaitingExecution(workspaceId: string, agentflowId: string, chatId: string, actionId?: string): Promise<ExecutionRecord & { resume: ExecutionResumeData }> {
  const collection = await executionCollection();
  const filter = { workspaceId, agentflowId, chatId, state: "WAITING" as NodeStatus, ...(actionId ? { "action.id": actionId } : {}) };
  const claimed = await collection.findOneAndUpdate(
    filter,
    { $set: { state: "INPROGRESS", updatedDate: new Date(), abortRequested: false }, $unset: { action: "" } },
    { sort: { createdDate: -1 }, returnDocument: "before" },
  );
  if (!claimed?.resume) {
    if (actionId && await collection.findOne({ workspaceId, agentflowId, chatId, state: "WAITING" }, { projection: { _id: 1 } })) {
      throw new AppError("That action is no longer waiting. Answer the latest one.", 409);
    }
    throw new AppError("Nothing in this chat is waiting for human input", 409);
  }
  return claimed as ExecutionRecord & { resume: ExecutionResumeData };
}

/**
 * Stops the chat's running executions (the running instance sees the flag within seconds) and ends any run
 * waiting for human input. Returns how many runs were affected.
 */
export async function requestAbort(workspaceId: string, agentflowId: string, chatId: string): Promise<{ running: string[]; waiting: number }> {
  const collection = await executionCollection();
  const running = await collection.find({ workspaceId, agentflowId, chatId, state: "INPROGRESS" }, { projection: { _id: 0, id: 1 } }).toArray();
  if (running.length) await collection.updateMany({ workspaceId, id: { $in: running.map((item) => item.id) } }, { $set: { abortRequested: true } });
  const now = new Date();
  const waiting = await collection.updateMany(
    { workspaceId, agentflowId, chatId, state: "WAITING" },
    { $set: { state: "TERMINATED", updatedDate: now, stoppedDate: now }, $unset: { resume: "", action: "" } },
  );
  return { running: running.map((item) => item.id), waiting: waiting.modifiedCount };
}

/**
 * Stops one run from the Executions screen. A run waiting for approval ends at once; a running one is
 * flagged, and the instance running it stops within seconds. Returns which of the two happened.
 */
export async function stopExecution(workspaceId: string, executionId: string): Promise<{ state: "TERMINATED" | "STOPPING" }> {
  const collection = await executionCollection();
  const now = new Date();
  const waiting = await collection.updateOne(
    { workspaceId, id: executionId, state: "WAITING" },
    { $set: { state: "TERMINATED", updatedDate: now, stoppedDate: now }, $unset: { resume: "", action: "" } },
  );
  if (waiting.modifiedCount) return { state: "TERMINATED" };
  const running = await collection.updateOne({ workspaceId, id: executionId, state: "INPROGRESS" }, { $set: { abortRequested: true } });
  if (running.modifiedCount) return { state: "STOPPING" };
  const exists = await collection.findOne({ workspaceId, id: executionId }, { projection: { _id: 0, id: 1 } });
  throw exists ? new AppError("This run has already ended", 409) : new AppError("Execution not found", 404);
}

export async function isAbortRequested(workspaceId: string, executionId: string): Promise<boolean> {
  const record = await (await executionCollection()).findOne({ workspaceId, id: executionId }, { projection: { _id: 0, abortRequested: 1 } });
  return record?.abortRequested === true;
}

export const executionFilterSchema = z.object({
  flowId: z.string().max(120).optional(),
  state: z.enum(["INPROGRESS", "FINISHED", "ERROR", "STOPPED", "TERMINATED", "TIMEOUT", "WAITING"]).optional(),
  sessionId: z.string().max(160).optional(),
  chatId: z.string().max(160).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type ExecutionFilters = z.infer<typeof executionFilterSchema>;

function filterQuery(workspaceId: string, filters: ExecutionFilters) {
  const created: Record<string, Date> = {};
  if (filters.from) created.$gte = filters.from;
  if (filters.to) created.$lte = filters.to;
  return {
    workspaceId,
    ...(filters.flowId ? { agentflowId: filters.flowId } : {}),
    ...(filters.state ? { state: filters.state } : {}),
    ...(filters.sessionId ? { sessionId: filters.sessionId } : {}),
    ...(filters.chatId ? { chatId: filters.chatId } : {}),
    ...(Object.keys(created).length ? { createdDate: created } : {}),
  };
}

export async function listExecutions(workspaceId: string, filters: ExecutionFilters): Promise<{ executions: ExecutionSummary[]; total: number }> {
  const collection = await executionCollection();
  const query = filterQuery(workspaceId, filters);
  const [executions, total] = await Promise.all([
    collection.aggregate<ExecutionSummary>([
      { $match: query },
      { $sort: { createdDate: -1 } },
      { $skip: (filters.page - 1) * filters.limit },
      { $limit: filters.limit },
      { $addFields: { stepCount: { $size: { $ifNull: ["$executionData", []] } } } },
      { $project: { _id: 0, workspaceId: 0, executionData: 0, resume: 0 } },
    ]).toArray(),
    collection.countDocuments(query),
  ]);
  return { executions, total };
}

export async function getExecution(workspaceId: string, executionId: string): Promise<ExecutionDetail> {
  const record = await (await executionCollection()).findOne({ workspaceId, id: executionId }, { projection: { _id: 0, workspaceId: 0, resume: 0 } });
  if (!record) throw new AppError("Execution not found", 404);
  return record as ExecutionDetail;
}

export async function deleteExecutions(workspaceId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const result = await (await executionCollection()).deleteMany({ workspaceId, id: { $in: ids } });
  return result.deletedCount;
}
