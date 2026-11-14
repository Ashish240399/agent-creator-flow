import test from "node:test";
import assert from "node:assert/strict";
import { CONVERSATIONS_PAGE_SIZE, paginate, readConversationFilters, readPage, summarizeConversations } from "../src/lib/agentflow/conversations.ts";

const at = (minute) => new Date(Date.UTC(2026, 10, 14, 10, minute));
const msg = (id, chatId, role, content, minute, extra = {}) => ({ id, chatId, sessionId: chatId, role, content, chatType: "EXTERNAL", createdDate: at(minute), ...extra });

const messages = [
  msg("u1", "chat-a", "userMessage", "What are your opening hours?", 1),
  msg("a1", "chat-a", "apiMessage", "9 to 5.", 2),
  msg("u2", "chat-a", "userMessage", "And on Sunday?", 3),
  msg("a2", "chat-a", "apiMessage", "Closed.", 4),
  msg("u3", "chat-b", "userMessage", "Refund please", 10, { chatType: "INTERNAL" }),
  msg("a3", "chat-b", "apiMessage", "Sure.", 11, { chatType: "INTERNAL" }),
  msg("a4", "chat-c", "apiMessage", "Welcome!", 5),
];
const feedback = [
  { messageId: "a1", chatId: "chat-a", rating: "THUMBS_UP" },
  { messageId: "a2", chatId: "chat-a", rating: "THUMBS_DOWN", content: "Wrong" },
  { messageId: "a3", chatId: "chat-b", rating: "THUMBS_UP" },
  // A rating on a user message (should never exist) is ignored.
  { messageId: "u3", chatId: "chat-b", rating: "THUMBS_DOWN" },
];

test("messages group into conversations, newest activity first", () => {
  const { conversations } = summarizeConversations(messages, feedback);
  assert.deepEqual(conversations.map((item) => item.chatId), ["chat-b", "chat-c", "chat-a"]);
  const a = conversations.find((item) => item.chatId === "chat-a");
  assert.equal(a.messageCount, 4);
  assert.equal(a.preview, "What are your opening hours?");
  assert.equal(a.startedAt, at(1).toISOString());
  assert.equal(a.lastAt, at(4).toISOString());
  assert.equal(a.thumbsUp, 1);
  assert.equal(a.thumbsDown, 1);
  assert.equal(conversations.find((item) => item.chatId === "chat-b").chatType, "INTERNAL");
});

test("the preview is the earliest question even when messages arrive newest first", () => {
  const { conversations } = summarizeConversations([...messages].reverse(), feedback);
  assert.equal(conversations.find((item) => item.chatId === "chat-a").preview, "What are your opening hours?");
  // A conversation with no question gets a placeholder.
  assert.equal(conversations.find((item) => item.chatId === "chat-c").preview, "(no question)");
});

test("long questions are shortened for the list", () => {
  const long = "word ".repeat(60);
  const { conversations } = summarizeConversations([msg("u", "c", "userMessage", long, 1)], []);
  assert.ok(conversations[0].preview.length <= 90);
  assert.ok(conversations[0].preview.endsWith("…"));
});

test("stats count messages and ratings; positive share is rounded", () => {
  const { stats } = summarizeConversations(messages, feedback);
  assert.deepEqual(stats, { messages: 7, conversations: 3, feedback: 3, positivePercent: 67 });
  assert.equal(summarizeConversations(messages, []).stats.positivePercent, null);
  assert.deepEqual(summarizeConversations([], []).stats, { messages: 0, conversations: 0, feedback: 0, positivePercent: null });
});

test("the feedback filter keeps conversations with that rating, and stats follow it", () => {
  const down = summarizeConversations(messages, feedback, { feedback: "THUMBS_DOWN" });
  assert.deepEqual(down.conversations.map((item) => item.chatId), ["chat-a"]);
  assert.deepEqual(down.stats, { messages: 4, conversations: 1, feedback: 2, positivePercent: 50 });
  const up = summarizeConversations(messages, feedback, { feedback: "THUMBS_UP" });
  assert.deepEqual(up.conversations.map((item) => item.chatId), ["chat-b", "chat-a"]);
});

test("filters are read from the query string; bad values are ignored", () => {
  const filters = readConversationFilters(new URLSearchParams("chatType=EXTERNAL&feedback=THUMBS_UP&from=2026-11-01&to=2026-11-14"));
  assert.equal(filters.chatType, "EXTERNAL");
  assert.equal(filters.feedback, "THUMBS_UP");
  assert.equal(filters.from.toISOString(), "2026-11-01T00:00:00.000Z");
  assert.equal(filters.to.toISOString(), "2026-11-14T23:59:59.999Z");
  assert.deepEqual(readConversationFilters(new URLSearchParams("chatType=ADMIN&feedback=meh&from=yesterday&to=2026-13-45")), {});
  assert.deepEqual(readConversationFilters(new URLSearchParams("from[$ne]=1")), {});
});

test("page numbers are clamped", () => {
  assert.equal(readPage(new URLSearchParams("page=3")), 3);
  for (const bad of ["page=0", "page=-2", "page=abc", "page=99999999", ""]) assert.equal(readPage(new URLSearchParams(bad)), 1, bad);
  const items = Array.from({ length: CONVERSATIONS_PAGE_SIZE * 2 + 3 }, (_, index) => index);
  assert.deepEqual(paginate(items, 3), { items: [40, 41, 42], page: 3, pages: 3 });
  assert.equal(paginate(items, 9).page, 3);
  assert.deepEqual(paginate([], 1), { items: [], page: 1, pages: 1 });
});
