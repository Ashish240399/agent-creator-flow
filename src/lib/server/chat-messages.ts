import "server-only";

import { randomUUID } from "node:crypto";
import type { AgentflowEvent, ChatHistoryItem, PendingAction } from "@/lib/agentflow/engine";
import { getDatabase } from "@/lib/server/mongo";

export type ChatMessageRecord = {
  id: string;
  workspaceId: string;
  chatflowid: string;
  role: "userMessage" | "apiMessage";
  content: string;
  chatId: string;
  sessionId: string;
  chatType: "INTERNAL" | "EXTERNAL";
  executionId?: string;
  agentFlowExecutedData?: AgentflowEvent[];
  /** Set on an answer that paused for human input. */
  action?: PendingAction;
  createdDate: Date;
};

const HISTORY_LIMIT = 100;
let messageIndexes: Promise<void> | undefined;

async function messageCollection() {
  const collection = (await getDatabase()).collection<ChatMessageRecord>("chat_messages");
  messageIndexes ??= Promise.all([
    collection.createIndex({ id: 1 }, { unique: true }),
    collection.createIndex({ workspaceId: 1, chatflowid: 1, sessionId: 1, createdDate: 1 }),
    collection.createIndex({ workspaceId: 1, chatflowid: 1, chatId: 1 }),
  ]).then(() => undefined);
  await messageIndexes;
  return collection;
}

export async function addChatMessage(input: Omit<ChatMessageRecord, "id" | "createdDate">): Promise<ChatMessageRecord> {
  const record: ChatMessageRecord = { id: randomUUID(), ...input, createdDate: new Date() };
  await (await messageCollection()).insertOne(record);
  return record;
}

/** Loads the stored conversation for a memory session, oldest first. */
export async function loadSessionHistory(workspaceId: string, chatflowid: string, sessionId: string): Promise<ChatHistoryItem[]> {
  const latest = await (await messageCollection())
    .find({ workspaceId, chatflowid, sessionId }, { projection: { role: 1, content: 1, createdDate: 1 } })
    .sort({ createdDate: -1 })
    .limit(HISTORY_LIMIT)
    .toArray();
  return latest.reverse().map((message) => ({
    role: message.role === "apiMessage" ? "assistant" : "user",
    content: message.content,
  }));
}
