import "server-only";

import { randomUUID } from "node:crypto";
import type { AgentflowEvent, ChatHistoryItem, PendingAction } from "@/lib/agentflow/engine";
import { MESSAGE_SCAN_LIMIT, paginate, summarizeConversations, type ConversationFeedback, type ConversationFilters } from "@/lib/agentflow/conversations";
import type { ChatMessageQuery } from "@/lib/agentflow/chat-message-query";
import type { UploadSummary } from "@/lib/agentflow/uploads";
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
  /** Names, types and sizes of what the person attached; the files themselves are not kept. */
  fileUploads?: UploadSummary[];
  /** Suggested next questions shown under an answer. */
  followUpPrompts?: string[];
  /** Text read from attached documents, kept so later turns can still refer to it. */
  attachmentText?: string;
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
    .find({ workspaceId, chatflowid, sessionId }, { projection: { role: 1, content: 1, attachmentText: 1, fileUploads: 1, createdDate: 1 } })
    .sort({ createdDate: -1 })
    .limit(HISTORY_LIMIT)
    .toArray();
  return latest.reverse().map((message) => ({
    role: message.role === "apiMessage" ? "assistant" : "user",
    content: historyContent(message),
  }));
}

/** What memory sees for a stored message: documents' text, and a note of images it can no longer see. */
function historyContent(message: Pick<ChatMessageRecord, "content" | "attachmentText" | "fileUploads">): string {
  const images = (message.fileUploads ?? []).filter((item) => item.type !== "file:full").map((item) => item.name);
  const note = images.length ? `\n\n[Attached ${images.length === 1 ? "image" : "images"}: ${images.join(", ")}]` : "";
  return message.content + (message.attachmentText ?? "") + note;
}

// ---- View Messages (S06) ----

/** Most messages one export file holds; the file says when it was cut. */
const MESSAGE_EXPORT_LIMIT = 50_000;

type FeedbackRow = ConversationFeedback & { workspaceId: string; chatflowid: string };

async function feedbackCollection() {
  return (await getDatabase()).collection<FeedbackRow>("chat_feedback");
}

function messageQuery(workspaceId: string, chatflowid: string, filters: ConversationFilters) {
  const query: Record<string, unknown> = { workspaceId, chatflowid };
  if (filters.chatType) query.chatType = filters.chatType;
  if (filters.from || filters.to) query.createdDate = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lte: filters.to } : {}) };
  return query;
}

/**
 * Conversations for one flow, newest first, with header stats. Reads at most the newest
 * MESSAGE_SCAN_LIMIT messages that match the filters; `truncated` says when more exist.
 */
export async function listConversations(workspaceId: string, chatflowid: string, filters: ConversationFilters, page: number) {
  const messages = await (await messageCollection())
    .find(messageQuery(workspaceId, chatflowid, filters), { projection: { _id: 0, id: 1, role: 1, content: 1, chatId: 1, sessionId: 1, chatType: 1, createdDate: 1 } })
    .sort({ createdDate: -1 })
    .limit(MESSAGE_SCAN_LIMIT + 1)
    .toArray();
  const truncated = messages.length > MESSAGE_SCAN_LIMIT;
  const scanned = truncated ? messages.slice(0, MESSAGE_SCAN_LIMIT) : messages;
  const answerIds = scanned.filter((message) => message.role === "apiMessage").map((message) => message.id);
  const feedback = answerIds.length
    ? await (await feedbackCollection()).find({ workspaceId, chatflowid, messageId: { $in: answerIds } }, { projection: { _id: 0, messageId: 1, chatId: 1, rating: 1 } }).toArray()
    : [];
  const { conversations, stats } = summarizeConversations(scanned, feedback, filters);
  const paged = paginate(conversations, page);
  return { conversations: paged.items, page: paged.page, pages: paged.pages, stats, truncated };
}

/** One conversation, oldest first, with each answer's rating and comment. */
export async function getConversation(workspaceId: string, chatflowid: string, chatId: string) {
  const messages = await (await messageCollection())
    .find({ workspaceId, chatflowid, chatId }, { projection: { _id: 0, id: 1, role: 1, content: 1, chatType: 1, sessionId: 1, executionId: 1, fileUploads: 1, createdDate: 1 } })
    .sort({ createdDate: 1 })
    .limit(1000)
    .toArray();
  const feedback = messages.length
    ? await (await feedbackCollection()).find({ workspaceId, chatflowid, chatId }, { projection: { _id: 0, messageId: 1, rating: 1, content: 1 } }).toArray()
    : [];
  const byMessage = new Map(feedback.map((item) => [item.messageId, item]));
  return messages.map((message) => {
    const rating = byMessage.get(message.id);
    return { ...message, ...(rating ? { feedback: { rating: rating.rating, ...(rating.content ? { content: rating.content } : {}) } } : {}) };
  });
}

/** Deletes one conversation, or every conversation of the flow, with their ratings. Conversation memory goes with them. */
export async function deleteConversations(workspaceId: string, chatflowid: string, chatId?: string): Promise<number> {
  const scope = { workspaceId, chatflowid, ...(chatId ? { chatId } : {}) };
  const result = await (await messageCollection()).deleteMany(scope);
  await (await feedbackCollection()).deleteMany(scope);
  return result.deletedCount ?? 0;
}

/** Every conversation of a flow for download, grouped by chat, oldest message first. */
export async function exportConversations(workspaceId: string, chatflowid: string) {
  const messages = await (await messageCollection())
    .find({ workspaceId, chatflowid }, { projection: { _id: 0, id: 1, role: 1, content: 1, chatId: 1, sessionId: 1, chatType: 1, executionId: 1, fileUploads: 1, createdDate: 1 } })
    .sort({ createdDate: 1 })
    .limit(MESSAGE_EXPORT_LIMIT)
    .toArray();
  const feedback = await (await feedbackCollection()).find({ workspaceId, chatflowid }, { projection: { _id: 0, messageId: 1, rating: 1, content: 1 } }).toArray();
  const byMessage = new Map(feedback.map((item) => [item.messageId, item]));
  const chats = new Map<string, { chatId: string; sessionId: string; chatType: string; messages: unknown[] }>();
  for (const message of messages) {
    let chat = chats.get(message.chatId);
    if (!chat) { chat = { chatId: message.chatId, sessionId: message.sessionId, chatType: message.chatType, messages: [] }; chats.set(message.chatId, chat); }
    const rating = byMessage.get(message.id);
    chat.messages.push({
      role: message.role === "apiMessage" ? "assistant" : "user",
      content: message.content,
      createdDate: new Date(message.createdDate).toISOString(),
      ...(message.executionId ? { executionId: message.executionId } : {}),
      ...(message.fileUploads?.length ? { fileUploads: message.fileUploads } : {}),
      ...(rating ? { feedback: { rating: rating.rating, ...(rating.content ? { content: rating.content } : {}) } } : {}),
    });
  }
  return { conversations: Array.from(chats.values()), truncated: messages.length >= MESSAGE_EXPORT_LIMIT };
}


// ---- Chat message API (GET and DELETE /api/v1/chatmessage/{flowId}) ----

function apiMessageQuery(workspaceId: string, chatflowid: string, query: ChatMessageQuery): Record<string, unknown> {
  const filter: Record<string, unknown> = { workspaceId, chatflowid };
  if (query.chatId) filter.chatId = query.chatId;
  if (query.sessionId) filter.sessionId = query.sessionId;
  if (query.chatType) filter.chatType = query.chatType;
  if (query.startDate || query.endDate) filter.createdDate = { ...(query.startDate ? { $gte: query.startDate } : {}), ...(query.endDate ? { $lte: query.endDate } : {}) };
  return filter;
}

/** IDs of the messages rated this way, so the feedback filter can run inside the message query. */
async function ratedMessageIds(workspaceId: string, chatflowid: string, rating: NonNullable<ChatMessageQuery["feedback"]>): Promise<string[]> {
  const rows = await (await feedbackCollection()).find({ workspaceId, chatflowid, rating }, { projection: { _id: 0, messageId: 1 } }).limit(MESSAGE_EXPORT_LIMIT).toArray();
  return rows.map((row) => row.messageId);
}

/** Messages of one flow for the API, each with its rating. Never includes attachment text or run details. */
export async function listChatMessages(workspaceId: string, chatflowid: string, query: ChatMessageQuery) {
  const filter = apiMessageQuery(workspaceId, chatflowid, query);
  if (query.feedback) filter.id = { $in: await ratedMessageIds(workspaceId, chatflowid, query.feedback) };
  const messages = await (await messageCollection())
    .find(filter, { projection: { _id: 0, id: 1, role: 1, content: 1, chatId: 1, sessionId: 1, chatType: 1, executionId: 1, fileUploads: 1, followUpPrompts: 1, action: 1, createdDate: 1 } })
    .sort({ createdDate: query.order === "ASC" ? 1 : -1 })
    .limit(query.limit)
    .toArray();
  const ids = messages.map((message) => message.id);
  const feedback = ids.length
    ? await (await feedbackCollection()).find({ workspaceId, chatflowid, messageId: { $in: ids } }, { projection: { _id: 0, messageId: 1, rating: 1, content: 1 } }).toArray()
    : [];
  const byMessage = new Map(feedback.map((item) => [item.messageId, item]));
  return messages.map((message) => {
    const rating = byMessage.get(message.id);
    return {
      ...message,
      chatflowid,
      createdDate: new Date(message.createdDate).toISOString(),
      ...(rating ? { feedback: { rating: rating.rating, ...(rating.content ? { content: rating.content } : {}) } } : {}),
    };
  });
}

/** Deletes the matching messages and their ratings. With no filters, every message of the flow. */
export async function deleteChatMessages(workspaceId: string, chatflowid: string, query: Omit<ChatMessageQuery, "order" | "limit">): Promise<number> {
  const filter = apiMessageQuery(workspaceId, chatflowid, { ...query, order: "ASC", limit: 1 });
  if (query.feedback) filter.id = { $in: await ratedMessageIds(workspaceId, chatflowid, query.feedback) };
  const messages = await messageCollection();
  const feedback = await feedbackCollection();
  let deleted = 0;
  // In batches, so a large flow never loads every ID at once.
  for (;;) {
    const batch = (await messages.find(filter, { projection: { _id: 0, id: 1 } }).limit(1000).toArray()).map((item) => item.id);
    if (!batch.length) break;
    const result = await messages.deleteMany({ workspaceId, chatflowid, id: { $in: batch } });
    await feedback.deleteMany({ workspaceId, chatflowid, messageId: { $in: batch } });
    deleted += result.deletedCount ?? 0;
    if (batch.length < 1000) break;
  }
  return deleted;
}
