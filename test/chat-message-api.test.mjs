import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const { parseChatMessageQuery } = await import("../src/lib/agentflow/chat-message-query.ts");
const { deleteChatMessages, listChatMessages } = await import("../src/lib/server/chat-messages.ts");

const params = (value) => new URLSearchParams(value);
const day = (d, minute = 0) => new Date(Date.UTC(2026, 10, d, 9, minute));

async function insert() {
  collections.clear();
  const db = (await globalThis.__agentCreatorMongoClient).db();
  const messages = db.collection("chat_messages");
  const feedback = db.collection("chat_feedback");
  const add = (id, chatId, role, d, extra = {}) => messages.insertOne({ id, workspaceId: "ws", chatflowid: "flow", chatId, sessionId: chatId, chatType: "EXTERNAL", role, content: id, createdDate: day(d), attachmentText: "SECRET FILE TEXT", agentFlowExecutedData: [{ secret: true }], ...extra });
  await add("q1", "c1", "userMessage", 10);
  await add("a1", "c1", "apiMessage", 10, { followUpPrompts: ["More?"] });
  await add("q2", "c2", "userMessage", 12, { chatType: "INTERNAL" });
  await add("a2", "c2", "apiMessage", 12, { chatType: "INTERNAL" });
  await messages.insertOne({ id: "other", workspaceId: "ws-2", chatflowid: "flow", chatId: "c1", sessionId: "c1", chatType: "EXTERNAL", role: "userMessage", content: "not yours", createdDate: day(11) });
  await feedback.insertOne({ workspaceId: "ws", chatflowid: "flow", chatId: "c1", messageId: "a1", rating: "THUMBS_DOWN", content: "wrong" });
  return { messages, feedback };
}

test("query parsing: Flowise names, defaults and checks", () => {
  assert.deepEqual(parseChatMessageQuery(params("")), { order: "DESC", limit: 100, chatId: undefined, sessionId: undefined, startDate: undefined, endDate: undefined });
  const query = parseChatMessageQuery(params("chatId=c1&chatType=external&feedbackType=thumbs_up&startDate=2026-11-01&endDate=2026-11-02&order=asc&limit=5"));
  assert.equal(query.chatType, "EXTERNAL");
  assert.equal(query.feedback, "THUMBS_UP");
  assert.equal(query.order, "ASC");
  assert.equal(query.limit, 5);
  assert.equal(query.endDate.toISOString(), "2026-11-02T23:59:59.999Z");
  for (const [bad, message] of [["chatType=X", /chatType/], ["order=up", /order/], ["limit=0", /limit/], ["limit=5000", /limit/], ["startDate=soon", /startDate/], ["startDate=2026-11-05&endDate=2026-11-01", /before/], [`chatId=${"x".repeat(200)}`, /too long/]]) {
    assert.throws(() => parseChatMessageQuery(params(bad)), message);
  }
});

test("list: filters, order, limit, ratings, and never another workspace or private fields", async () => {
  await insert();
  const all = await listChatMessages("ws", "flow", parseChatMessageQuery(params("")));
  assert.deepEqual(all.map((item) => item.id).sort(), ["a1", "a2", "q1", "q2"]);
  assert.ok(all.every((item) => !("attachmentText" in item) && !("agentFlowExecutedData" in item) && !("workspaceId" in item)));
  const asc = await listChatMessages("ws", "flow", parseChatMessageQuery(params("order=ASC&limit=2")));
  assert.deepEqual(asc.map((item) => item.id), ["q1", "a1"]);
  assert.deepEqual(asc[1].feedback, { rating: "THUMBS_DOWN", content: "wrong" });
  assert.deepEqual(asc[1].followUpPrompts, ["More?"]);
  assert.equal(asc[0].createdDate, "2026-11-10T09:00:00.000Z");
  assert.deepEqual((await listChatMessages("ws", "flow", parseChatMessageQuery(params("chatType=INTERNAL")))).map((item) => item.id).sort(), ["a2", "q2"]);
  assert.deepEqual((await listChatMessages("ws", "flow", parseChatMessageQuery(params("feedbackType=THUMBS_DOWN")))).map((item) => item.id), ["a1"]);
  assert.deepEqual((await listChatMessages("ws", "flow", parseChatMessageQuery(params("startDate=2026-11-11")))).map((item) => item.id).sort(), ["a2", "q2"]);
  assert.deepEqual((await listChatMessages("ws", "flow", parseChatMessageQuery(params("chatId=c1&endDate=2026-11-10")))).map((item) => item.id).sort(), ["a1", "q1"]);
});

test("delete: only matching messages and their ratings, never another workspace", async () => {
  const { messages, feedback } = await insert();
  assert.equal(await deleteChatMessages("ws", "flow", { chatId: "c1" }), 2);
  assert.deepEqual(messages.docs.map((item) => item.id).sort(), ["a2", "other", "q2"]);
  assert.equal(feedback.docs.length, 0);
  assert.equal(await deleteChatMessages("ws", "flow", {}), 2);
  assert.deepEqual(messages.docs.map((item) => item.id), ["other"]);
});
