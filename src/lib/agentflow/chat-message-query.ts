// Query parameters for the chat message API (GET and DELETE /api/v1/chatmessage/{flowId}), with Flowise's names.

export type ChatMessageQuery = {
  chatId?: string;
  sessionId?: string;
  chatType?: "INTERNAL" | "EXTERNAL";
  feedback?: "THUMBS_UP" | "THUMBS_DOWN";
  startDate?: Date;
  endDate?: Date;
  order: "ASC" | "DESC";
  limit: number;
};

export const DEFAULT_MESSAGE_LIMIT = 100;
export const MAX_MESSAGE_LIMIT = 1000;

export class QueryError extends Error {}

/** A date as YYYY-MM-DD (start or end of that day, UTC) or a full ISO timestamp. */
function parseDate(value: string | null, endOfDay: boolean, name: string): Date | undefined {
  if (!value) return undefined;
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dayOnly ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : value);
  if (Number.isNaN(date.getTime())) throw new QueryError(`${name} must be a date like 2026-11-15`);
  return date;
}

function idParam(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim();
  if (!value) return undefined;
  if (value.length > 160) throw new QueryError(`${name} is too long`);
  return value;
}

/** Reads and checks the query string. Throws QueryError with a message for the caller. */
export function parseChatMessageQuery(params: URLSearchParams): ChatMessageQuery {
  const query: ChatMessageQuery = { order: "DESC", limit: DEFAULT_MESSAGE_LIMIT };
  query.chatId = idParam(params, "chatId");
  query.sessionId = idParam(params, "sessionId");

  const chatType = params.get("chatType")?.toUpperCase();
  if (chatType) {
    if (chatType !== "INTERNAL" && chatType !== "EXTERNAL") throw new QueryError("chatType must be INTERNAL or EXTERNAL");
    query.chatType = chatType;
  }
  const feedback = params.get("feedbackType") ?? params.get("feedback");
  if (feedback) {
    const value = feedback.toUpperCase();
    if (value !== "THUMBS_UP" && value !== "THUMBS_DOWN") throw new QueryError("feedbackType must be THUMBS_UP or THUMBS_DOWN");
    query.feedback = value;
  }
  query.startDate = parseDate(params.get("startDate"), false, "startDate");
  query.endDate = parseDate(params.get("endDate"), true, "endDate");
  if (query.startDate && query.endDate && query.startDate > query.endDate) throw new QueryError("startDate must be before endDate");

  const order = params.get("order")?.toUpperCase();
  if (order) {
    if (order !== "ASC" && order !== "DESC") throw new QueryError("order must be ASC or DESC");
    query.order = order;
  }
  const limit = params.get("limit");
  if (limit) {
    const number = Number(limit);
    if (!Number.isInteger(number) || number < 1 || number > MAX_MESSAGE_LIMIT) throw new QueryError(`limit must be a whole number from 1 to ${MAX_MESSAGE_LIMIT}`);
    query.limit = number;
  }
  return query;
}
