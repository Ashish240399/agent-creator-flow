import "server-only";

import { randomUUID } from "node:crypto";
import type { AgentflowEvent, NodeStatus } from "@/lib/agentflow/engine";
import { getDatabase } from "@/lib/server/mongo";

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
  createdDate: Date;
  updatedDate: Date;
  stoppedDate?: Date;
};

let executionIndexes: Promise<void> | undefined;

async function executionCollection() {
  const collection = (await getDatabase()).collection<ExecutionRecord>("executions");
  executionIndexes ??= Promise.all([
    collection.createIndex({ id: 1 }, { unique: true }),
    collection.createIndex({ workspaceId: 1, agentflowId: 1, createdDate: -1 }),
    collection.createIndex({ workspaceId: 1, sessionId: 1 }),
  ]).then(() => undefined);
  await executionIndexes;
  return collection;
}

export async function startExecution(input: {
  workspaceId: string;
  agentflowId: string;
  sessionId: string;
  chatId: string;
}): Promise<ExecutionRecord> {
  const now = new Date();
  const record: ExecutionRecord = {
    id: randomUUID(),
    ...input,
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
  const finalStopped = snapshot.status === "STOPPED" || snapshot.status === "TIMEOUT" || snapshot.status === "TERMINATED";
  await (await executionCollection()).updateOne(
    { workspaceId, id: executionId },
    {
      $set: {
        state: snapshot.status,
        executionData: snapshot.executed,
        flowState: snapshot.state,
        updatedDate: now,
        ...(finalStopped ? { stoppedDate: now } : {}),
      },
    },
  );
}

export async function finishExecution(workspaceId: string, executionId: string, status: NodeStatus): Promise<void> {
  const now = new Date();
  await (await executionCollection()).updateOne(
    { workspaceId, id: executionId, state: "INPROGRESS" },
    { $set: { state: status, updatedDate: now, ...(status !== "FINISHED" ? { stoppedDate: now } : {}) } },
  );
}
