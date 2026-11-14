import test from "node:test";
import assert from "node:assert/strict";
import { ChatOpenAI } from "@langchain/openai";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";
import { BUILT_IN_TEMPLATES } from "../src/lib/agentflow/templates/index.ts";

const template = (id) => BUILT_IN_TEMPLATES.find((item) => item.id === id);
const base = { flowId: "flow-t", chatId: "chat-t", sessionId: "session-t", history: [], credentials: { key: { provider: "openai", apiKey: "sk-test" } } };
// Checkpoints are stored in MongoDB between requests, so they pass through JSON as the database does.
const stored = (value) => JSON.parse(JSON.stringify(value));

/** What "Use template" plus picking a model key gives: the template's graph with a key on every model node. */
function withKey(flowData, extraConfig = {}) {
  const copy = structuredClone(flowData);
  for (const node of copy.nodes) {
    if (["agent", "llm", "conditionAgent"].includes(node.data.nodeType)) node.data.config.credentialId = "key";
    Object.assign(node.data.config, extraConfig[node.id] ?? {});
  }
  return copy;
}

/** Replaces the model with `reply(system, input)`, recording every call. */
function fakeModel(t, reply) {
  const calls = [];
  t.mock.method(ChatOpenAI.prototype, "stream", async function (messages) {
    const system = String(messages[0].content);
    const input = String(messages.at(-1).content);
    calls.push({ system, input });
    const text = reply(system, input);
    return (async function* () { yield { content: text }; })();
  });
  return calls;
}
const isChooser = (system) => system.includes("Choose the best matching scenario");
const ran = (result) => result.executed.filter((event) => event.status === "FINISHED").map((event) => event.nodeId);

test("support router sends each scenario down its own branch", async (t) => {
  const flowData = withKey(template("builtin-support-router").flowData);
  for (const [choice, expected, text] of [["1", "agent-1", "billing answer"], ["2", "agent-2", "tech answer"], ["0", "directReply-1", /tell me a little more/]]) {
    t.mock.restoreAll();
    fakeModel(t, (system) => (isChooser(system) ? choice : system.includes("billing") ? "billing answer" : "tech answer"));
    const result = await runAgentflow({ ...base, flowData, question: "help" });
    assert.deepEqual(ran(result), ["start-1", "conditionAgent-1", expected]);
    if (typeof text === "string") assert.equal(result.text, text); else assert.match(result.text, text);
  }
});

test("approval template: the final reply sees the draft and the reviewer's notes, even without chat history", async (t) => {
  const flowData = withKey(template("builtin-approved-reply").flowData);
  const calls = fakeModel(t, (system, input) => (system.startsWith("Write a short") ? "DRAFT TEXT" : `FINAL from: ${input}`));
  const paused = await runAgentflow({ ...base, flowData, question: "Can I change my plan?" });
  assert.equal(paused.action.type, "humanInput");
  assert.match(paused.action.message, /DRAFT TEXT/);
  const checkpoint = stored(paused.checkpoint);

  const approved = await runAgentflow({ ...base, flowData, question: "Can I change my plan?", resume: checkpoint, humanInput: { type: "proceed", feedback: "Mention the 30-day window" } });
  const finalInput = calls.at(-1).input;
  assert.match(finalInput, /DRAFT TEXT/);
  assert.match(finalInput, /Mention the 30-day window/);
  assert.match(approved.text, /^FINAL from:/);

  const approvedNoNotes = await runAgentflow({ ...base, flowData, question: "Can I change my plan?", resume: checkpoint, humanInput: { type: "proceed" } });
  assert.match(calls.at(-1).input, /DRAFT TEXT/);
  assert.match(approvedNoNotes.text, /^FINAL from:/);

  const rejected = await runAgentflow({ ...base, flowData, question: "Can I change my plan?", resume: checkpoint, humanInput: { type: "reject" } });
  assert.equal(rejected.text, "The draft was not approved, so nothing was sent.");
});

test("extraction template returns the four fields as JSON", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async () => ({ name: "Ana", email: "ana@example.com", topic: "sales", urgent: true }) }));
  const result = await runAgentflow({ ...base, flowData: withKey(template("builtin-structured-extraction").flowData), question: "Hi, Ana here (ana@example.com), need a quote fast" });
  assert.deepEqual(JSON.parse(result.text), { name: "Ana", email: "ana@example.com", topic: "sales", urgent: true });
});

test("RAG template answers when the passages fit", async (t) => {
  fakeModel(t, (system) => (isChooser(system) ? "1" : "ANSWER"));
  const queries = [];
  const flowData = withKey(template("builtin-rag-rewrite-loop").flowData, { "retriever-1": { storeIds: ["store-a"] } });
  const result = await runAgentflow({ ...base, flowData, question: "refund policy?", retrieveChunks: async (_ids, query) => { queries.push(query); return [{ storeId: "store-a", documentId: "d", name: "policy.pdf", index: 0, text: "30 days", score: 1 }]; } });
  assert.equal(result.text, "ANSWER");
  assert.deepEqual(queries.slice(0, 1), ["refund policy?"]);
  assert.ok(ran(result).includes("agent-1"));
});

test("RAG template rewrites and searches again twice, then says nothing was found", async (t) => {
  let rewrites = 0;
  fakeModel(t, (system) => (isChooser(system) ? "0" : system.startsWith("Rewrite") ? `query ${++rewrites}` : "ANSWER"));
  const queries = [];
  const flowData = withKey(template("builtin-rag-rewrite-loop").flowData, { "retriever-1": { storeIds: ["store-a"] } });
  const result = await runAgentflow({ ...base, flowData, question: "refund policy?", retrieveChunks: async (_ids, query) => { queries.push(query); return []; } });
  assert.deepEqual(queries, ["refund policy?", "query 1", "query 2"]);
  assert.equal(result.text, "I could not find this in the documents I have. Try asking in a different way, or contact the team directly.");
});
