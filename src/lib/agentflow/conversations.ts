/**
 * Pure helpers for the View Messages screen: filters, grouping messages into conversations,
 * and the header stats. Kept free of database code so they can be tested directly.
 */

export type ConversationMessage = {
  id: string;
  role: "userMessage" | "apiMessage";
  content: string;
  chatId: string;
  sessionId: string;
  chatType: "INTERNAL" | "EXTERNAL";
  executionId?: string;
  createdDate: Date | string;
};

export type ConversationFeedback = { messageId: string; chatId: string; rating: "THUMBS_UP" | "THUMBS_DOWN"; content?: string };

export type ConversationSummary = {
  chatId: string;
  sessionId: string;
  chatType: "INTERNAL" | "EXTERNAL";
  /** The first question, shortened, so the list says what each chat was about. */
  preview: string;
  messageCount: number;
  startedAt: string;
  lastAt: string;
  thumbsUp: number;
  thumbsDown: number;
};

export type ConversationStats = {
  messages: number;
  conversations: number;
  feedback: number;
  /** Share of ratings that are thumbs up, 0 to 100, or null when there are no ratings. */
  positivePercent: number | null;
};

export type ConversationFilters = {
  chatType?: "INTERNAL" | "EXTERNAL";
  feedback?: "THUMBS_UP" | "THUMBS_DOWN";
  from?: Date;
  to?: Date;
};

/** The most messages read for one listing. Older ones are left out and the screen says so. */
export const MESSAGE_SCAN_LIMIT = 5000;
export const CONVERSATIONS_PAGE_SIZE = 20;
const PREVIEW_LENGTH = 90;

/** Reads filters from a query string. Unknown or malformed values are ignored, never an error. */
export function readConversationFilters(params: URLSearchParams): ConversationFilters {
  const filters: ConversationFilters = {};
  const chatType = params.get("chatType");
  if (chatType === "INTERNAL" || chatType === "EXTERNAL") filters.chatType = chatType;
  const feedback = params.get("feedback");
  if (feedback === "THUMBS_UP" || feedback === "THUMBS_DOWN") filters.feedback = feedback;
  const from = parseDay(params.get("from"), false);
  const to = parseDay(params.get("to"), true);
  if (from) filters.from = from;
  if (to) filters.to = to;
  return filters;
}

/** A yyyy-mm-dd day in UTC; `endOfDay` makes "to" include the whole day. */
function parseDay(value: string | null, endOfDay: boolean): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function readPage(params: URLSearchParams): number {
  const page = Number.parseInt(params.get("page") ?? "1", 10);
  return Number.isFinite(page) && page >= 1 && page <= 10_000 ? page : 1;
}

function time(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function iso(value: Date | string | number): string {
  return new Date(time(value)).toISOString();
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…` : flat;
}

/**
 * Groups messages into conversations (by chatId), newest activity first, and applies the
 * feedback filter (a conversation matches when any of its answers got that rating).
 * Date and chat-type filters are applied by the query that loads `messages`.
 */
export function summarizeConversations(
  messages: ConversationMessage[],
  feedback: ConversationFeedback[],
  filters: Pick<ConversationFilters, "feedback"> = {},
): { conversations: ConversationSummary[]; stats: ConversationStats } {
  const ratings = new Map<string, ConversationFeedback["rating"]>();
  for (const item of feedback) ratings.set(item.messageId, item.rating);

  type Entry = ConversationSummary & { firstTime: number; lastTime: number; previewTime: number };
  const byChat = new Map<string, Entry>();
  for (const message of messages) {
    const at = time(message.createdDate);
    let entry = byChat.get(message.chatId);
    if (!entry) {
      entry = { chatId: message.chatId, sessionId: message.sessionId, chatType: message.chatType, preview: "", messageCount: 0, startedAt: iso(at), lastAt: iso(at), thumbsUp: 0, thumbsDown: 0, firstTime: Number.POSITIVE_INFINITY, lastTime: Number.NEGATIVE_INFINITY, previewTime: Number.POSITIVE_INFINITY };
      byChat.set(message.chatId, entry);
    }
    entry.messageCount += 1;
    if (at < entry.firstTime) { entry.firstTime = at; entry.startedAt = iso(at); }
    if (at > entry.lastTime) { entry.lastTime = at; entry.lastAt = iso(at); }
    // The earliest question in the conversation is its preview, whatever order messages arrive in.
    if (message.role === "userMessage" && at < entry.previewTime) { entry.previewTime = at; entry.preview = preview(message.content); }
    const rating = message.role === "apiMessage" ? ratings.get(message.id) : undefined;
    if (rating === "THUMBS_UP") entry.thumbsUp += 1;
    if (rating === "THUMBS_DOWN") entry.thumbsDown += 1;
  }

  let conversations = Array.from(byChat.values());
  if (filters.feedback === "THUMBS_UP") conversations = conversations.filter((item) => item.thumbsUp > 0);
  if (filters.feedback === "THUMBS_DOWN") conversations = conversations.filter((item) => item.thumbsDown > 0);
  conversations.sort((a, b) => b.lastTime - a.lastTime || a.chatId.localeCompare(b.chatId));

  let up = 0;
  let down = 0;
  let count = 0;
  for (const item of conversations) { up += item.thumbsUp; down += item.thumbsDown; count += item.messageCount; }
  const rated = up + down;
  return {
    conversations: conversations.map((item): ConversationSummary => ({
      chatId: item.chatId, sessionId: item.sessionId, chatType: item.chatType, preview: item.preview || "(no question)",
      messageCount: item.messageCount, startedAt: item.startedAt, lastAt: item.lastAt, thumbsUp: item.thumbsUp, thumbsDown: item.thumbsDown,
    })),
    stats: { messages: count, conversations: conversations.length, feedback: rated, positivePercent: rated ? Math.round((up / rated) * 100) : null },
  };
}

export function paginate<T>(items: T[], page: number, pageSize = CONVERSATIONS_PAGE_SIZE): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return { items: items.slice((current - 1) * pageSize, current * pageSize), page: current, pages };
}
