import test from "node:test";
import assert from "node:assert/strict";

/** In-memory stand-in for the MongoDB calls in src/lib/server/chat-messages.ts. */
function matchValue(actual, expected) {
  if (expected && typeof expected === "object" && !(expected instanceof Date) && !Array.isArray(expected)) {
    return Object.entries(expected).every(([op, value]) => {
      if (op === "$in") return value.includes(actual);
      if (op === "$gte") return actual >= value;
      if (op === "$lte") return actual <= value;
      throw new Error(`unsupported operator ${op}`);
    });
  }
  return actual instanceof Date && expected instanceof Date ? actual.getTime() === expected.getTime() : actual === expected;
}
const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => matchValue(doc[key], value));

function fakeCollection() {
  const docs = [];
  return {
    docs,
    async createIndex() { return "ok"; },
    async insertOne(doc) { docs.push(structuredClone(doc)); return { acknowledged: true }; },
    find(filter) {
      let result = docs.filter((doc) => matches(doc, filter));
      const cursor = {
        sort(spec) { const [[key, dir]] = Object.entries(spec); result = [...result].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * dir); return cursor; },
        limit(count) { result = result.slice(0, count); return cursor; },
        async toArray() { return result.map((doc) => structuredClone(doc)); },
      };
      return cursor;
    },
    async deleteMany(filter) {
      const before = docs.length;
      for (let index = docs.length - 1; index >= 0; index -= 1) if (matches(docs[index], filter)) docs.splice(index, 1);
      return { deletedCount: before - docs.length };
    },
  };
}

const collections = new Map();
const collection = (name) => { if (!collections.has(name)) collections.set(name, fakeCollection()); return collections.get(name); };
globalThis.__agentCreatorMongoClient = Promise.resolve({ db: () => ({ collection }) });
process.env.MONGODB_URI ??= "mongodb://fake";

const { deleteConversations, exportConversations, getConversation, listConversations } = await import("../src/lib/server/chat-messages.ts");

const day = (d, minute = 0) => new Date(Date.UTC(2026, 10, d, 9, minute));
function seed() {
  collections.clear();
  const messages = collection("chat_messages");
  const add = (id, workspaceId, chatflowid, chatId, role, content, createdDate, chatType = "EXTERNAL") =>
    messages.docs.push({ id, workspaceId, chatflowid, chatId, sessionId: chatId, role, content, chatType, createdDate });
  add("u1", "ws-a", "flow-1", "c1", "userMessage", "Hi", day(10, 0));
  add("a1", "ws-a", "flow-1", "c1", "apiMessage", "Hello!", day(10, 1));
  add("u2", "ws-a", "flow-1", "c2", "userMessage", "Test from the builder", day(12, 0), "INTERNAL");
  add("a2", "ws-a", "flow-1", "c2", "apiMessage", "Works", day(12, 1), "INTERNAL");
  add("u3", "ws-a", "flow-2", "c3", "userMessage", "Other flow", day(12, 2));
  // Another workspace's flow with the same IDs must never show up.
  add("x1", "ws-b", "flow-1", "c1", "userMessage", "Not yours", day(13, 0));
  collection("chat_feedback").docs.push(
    { workspaceId: "ws-a", chatflowid: "flow-1", chatId: "c1", messageId: "a1", rating: "THUMBS_DOWN", content: "Too short" },
    { workspaceId: "ws-b", chatflowid: "flow-1", chatId: "c1", messageId: "x9", rating: "THUMBS_UP" },
  );
}

test("listing shows only this workspace's flow, with stats", async () => {
  seed();
  const result = await listConversations("ws-a", "flow-1", {}, 1);
  assert.deepEqual(result.conversations.map((item) => item.chatId), ["c2", "c1"]);
  assert.deepEqual(result.stats, { messages: 4, conversations: 2, feedback: 1, positivePercent: 0 });
  assert.equal(result.truncated, false);
  assert.equal(JSON.stringify(result).includes("Not yours"), false);
});

test("listing applies chat type, date and feedback filters", async () => {
  seed();
  assert.deepEqual((await listConversations("ws-a", "flow-1", { chatType: "INTERNAL" }, 1)).conversations.map((item) => item.chatId), ["c2"]);
  assert.deepEqual((await listConversations("ws-a", "flow-1", { from: day(11), to: day(12, 59) }, 1)).conversations.map((item) => item.chatId), ["c2"]);
  assert.deepEqual((await listConversations("ws-a", "flow-1", { feedback: "THUMBS_DOWN" }, 1)).conversations.map((item) => item.chatId), ["c1"]);
  assert.deepEqual((await listConversations("ws-a", "flow-1", { feedback: "THUMBS_UP" }, 1)).conversations, []);
});

test("a transcript is oldest first, with the rating and comment on the answer", async () => {
  seed();
  const messages = await getConversation("ws-a", "flow-1", "c1");
  assert.deepEqual(messages.map((item) => item.id), ["u1", "a1"]);
  assert.deepEqual(messages[1].feedback, { rating: "THUMBS_DOWN", content: "Too short" });
  assert.equal(messages[0].feedback, undefined);
  assert.deepEqual(await getConversation("ws-b", "flow-1", "c2"), []);
});

test("deleting one conversation removes its messages and ratings only", async () => {
  seed();
  assert.equal(await deleteConversations("ws-a", "flow-1", "c1"), 2);
  assert.deepEqual((await listConversations("ws-a", "flow-1", {}, 1)).conversations.map((item) => item.chatId), ["c2"]);
  assert.equal(collection("chat_feedback").docs.some((item) => item.workspaceId === "ws-a"), false);
  // The other workspace's conversation with the same IDs is untouched.
  assert.equal(collection("chat_messages").docs.some((item) => item.id === "x1"), true);
  assert.equal(collection("chat_feedback").docs.some((item) => item.workspaceId === "ws-b"), true);
});

test("deleting all conversations of a flow leaves other flows and workspaces alone", async () => {
  seed();
  assert.equal(await deleteConversations("ws-a", "flow-1"), 4);
  assert.equal(collection("chat_messages").docs.some((item) => item.chatflowid === "flow-2"), true);
  assert.equal(collection("chat_messages").docs.some((item) => item.workspaceId === "ws-b"), true);
});

test("export groups messages by conversation with ratings", async () => {
  seed();
  const { conversations, truncated } = await exportConversations("ws-a", "flow-1");
  assert.equal(truncated, false);
  assert.deepEqual(conversations.map((item) => item.chatId), ["c1", "c2"]);
  assert.deepEqual(conversations[0].messages, [
    { role: "user", content: "Hi", createdDate: day(10, 0).toISOString() },
    { role: "assistant", content: "Hello!", createdDate: day(10, 1).toISOString(), feedback: { rating: "THUMBS_DOWN", content: "Too short" } },
  ]);
  assert.equal(JSON.stringify(conversations).includes("Not yours"), false);
});
