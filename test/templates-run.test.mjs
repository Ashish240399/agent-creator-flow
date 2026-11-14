import test from "node:test";
import assert from "node:assert/strict";
import { ChatOpenAI } from "@langchain/openai";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";
import { BUILT_IN_TEMPLATES } from "../src/lib/agentflow/templates/index.ts";
import { runSandboxedCode } from "../src/lib/server/sandbox.ts";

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
  const calls = fakeModel(t, (system) => (isChooser(system) ? "0" : system.startsWith("Rewrite") ? `query ${++rewrites}` : "ANSWER"));
  const queries = [];
  const flowData = withKey(template("builtin-rag-rewrite-loop").flowData, { "retriever-1": { storeIds: ["store-a"] } });
  const result = await runAgentflow({ ...base, flowData, question: "refund policy?", retrieveChunks: async (_ids, query) => { queries.push(query); return []; } });
  assert.deepEqual(queries, ["refund policy?", "query 1", "query 2"]);
  const rewriteInputs = calls.filter((call) => call.system.startsWith("Rewrite")).map((call) => call.input);
  assert.equal(rewriteInputs.length, 2, "no rewrite runs after the last search");
  assert.match(rewriteInputs[0], /refund policy\?/);
  assert.match(rewriteInputs[1], /query 1/, "the second rewrite knows what was already tried");
  assert.equal(result.text, "I could not find this in the documents I have. Try asking in a different way, or contact the team directly.");
});

test("deep research splits the question, researches each part, then writes one report", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async () => ({ questions: ["Who uses it?", "What does it cost?"] }) }));
  const calls = fakeModel(t, (system, input) => (system.startsWith("You research") ? `FINDING(${input})` : `REPORT from: ${input}`));
  const result = await runAgentflow({ ...base, flowData: withKey(template("builtin-deep-research").flowData), question: "Should we adopt tool X?" });
  const research = calls.filter((call) => call.system.startsWith("You research")).map((call) => call.input);
  assert.equal(template("builtin-deep-research").flowData.nodes.find((n) => n.id === "iteration-1").data.config.parallel, true, "sub-questions are researched at the same time");
  assert.deepEqual(research, ["Who uses it?", "What does it cost?"]);
  const report = calls.at(-1).input;
  assert.match(report, /Should we adopt tool X\?/);
  assert.match(report, /FINDING\(Who uses it\?\)/);
  assert.match(report, /FINDING\(What does it cost\?\)/);
  assert.match(result.text, /^REPORT from:/);
});

test("supervisor sends work to the researcher and the writer, then delivers with their notes", async (t) => {
  const choices = ["1", "2", "0"];
  const calls = fakeModel(t, (system) => (isChooser(system) ? choices.shift() : system.startsWith("You are the researcher") ? "RESEARCH NOTES" : system.startsWith("You are the writer") ? "DRAFT ANSWER" : "DELIVERED"));
  const result = await runAgentflow({ ...base, flowData: withKey(template("builtin-supervisor-workers").flowData), question: "Explain our refund rules" });
  assert.deepEqual(ran(result).filter((id) => id !== "start-1" && id !== "conditionAgent-1" && !id.startsWith("loop")), ["agent-1", "agent-2", "llm-1"]);
  const supervisorInputs = calls.filter((call) => isChooser(call.system)).map((call) => call.input);
  assert.match(supervisorInputs[1], /RESEARCH NOTES/, "the supervisor sees the work done so far");
  assert.match(calls.at(-1).input, /RESEARCH NOTES[\s\S]*DRAFT ANSWER/);
  assert.equal(result.text, "DELIVERED");
});

test("supervisor stops handing out work after the round limit", async (t) => {
  let research = 0;
  fakeModel(t, (system) => (isChooser(system) ? "1" : system.startsWith("You are the researcher") ? `notes ${++research}` : "DELIVERED"));
  const result = await runAgentflow({ ...base, flowData: withKey(template("builtin-supervisor-workers").flowData), question: "Q" });
  assert.equal(research, 3, "the first round plus two repeats");
  assert.equal(result.text, "DELIVERED");
});

/** The SQL template with an endpoint filled in, as a person would after opening it. */
const sqlFlow = () => withKey(template("builtin-sql-agent").flowData, { "http-1": { url: "https://db.example.com/query" } });
const runCode = async (code, globals) => (await runSandboxedCode(code, globals)).output;

test("SQL agent: writes a query, runs it, and explains the rows", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async () => ({ sql: "SELECT count(*) AS n FROM orders" }) }));
  const calls = fakeModel(t, () => "There are 42 orders.");
  const requests = [];
  const result = await runAgentflow({ ...base, flowData: sqlFlow(), question: "How many orders?", runCode, httpRequest: async (request) => { requests.push(request); return JSON.stringify({ rows: [{ n: 42 }] }); } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].errorResponses, "continue", "a 4xx or 5xx from the database comes back for a retry instead of ending the run");
  assert.deepEqual(JSON.parse(requests[0].body), { query: "SELECT count(*) AS n FROM orders" });
  assert.match(calls.at(-1).input, /"n":42/);
  assert.match(calls.at(-1).input, /How many orders\?/);
  assert.equal(result.text, "There are 42 orders.");
});

test("SQL agent: a database error sends the query back to be fixed, with the error", async (t) => {
  const writerInputs = [];
  const queries = ["SELECT nme FROM users", "SELECT name FROM users"];
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async (messages) => { writerInputs.push(String(messages.at(-1).content)); return { sql: queries.shift() }; } }));
  fakeModel(t, () => "Ana and Bo.");
  const result = await runAgentflow({ ...base, flowData: sqlFlow(), question: "Who are our users?", runCode, httpRequest: async (request) => (JSON.parse(request.body).query.includes("nme") ? JSON.stringify({ error: "column nme does not exist" }) : JSON.stringify({ rows: [{ name: "Ana" }, { name: "Bo" }] })) });
  assert.equal(writerInputs.length, 2);
  assert.match(writerInputs[1], /column nme does not exist/);
  assert.match(writerInputs[1], /SELECT nme FROM users/);
  assert.equal(result.text, "Ana and Bo.");
});

test("SQL agent: anything but one read-only query is never sent, and it gives up after the retries", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async () => ({ sql: "DELETE FROM users; SELECT 1" }) }));
  fakeModel(t, () => "unused");
  const requests = [];
  const result = await runAgentflow({ ...base, flowData: sqlFlow(), question: "Clean up", runCode, httpRequest: async (request) => { requests.push(request); return "{}"; } });
  assert.equal(requests.length, 0, "no write query reaches the database");
  assert.match(result.text, /could not get a working query/i);
});

test("agent as tool: hands the question to another flow and builds the answer on its reply", async (t) => {
  const calls = fakeModel(t, (system) => (isChooser(system) ? "1" : "FINAL"));
  const delegated = [];
  const flowData = withKey(template("builtin-agent-as-tool").flowData, { "executeFlow-1": { flowId: "specialist-flow" } });
  const result = await runAgentflow({ ...base, flowData, question: "What does clause 7 mean?", executeFlow: async (flowId, input) => { delegated.push([flowId, input]); return "SPECIALIST SAYS"; } });
  assert.deepEqual(delegated, [["specialist-flow", "What does clause 7 mean?"]]);
  assert.match(calls.at(-1).input, /SPECIALIST SAYS/);
  assert.match(calls.at(-1).input, /clause 7/);
  assert.equal(result.text, "FINAL");
});

test("agent as tool: answers directly when the specialist is not needed", async (t) => {
  fakeModel(t, (system) => (isChooser(system) ? "0" : "DIRECT"));
  let delegated = 0;
  const flowData = withKey(template("builtin-agent-as-tool").flowData, { "executeFlow-1": { flowId: "specialist-flow" } });
  const result = await runAgentflow({ ...base, flowData, question: "Hi", executeFlow: async () => { delegated += 1; return ""; } });
  assert.equal(delegated, 0);
  assert.equal(result.text, "DIRECT");
});

test("handoff: the front desk answers what it can, and hands the rest over with its note", async (t) => {
  const calls = fakeModel(t, (system, input) => (system.startsWith("You are the front desk") ? (input.includes("refund") ? "HANDOFF: refund above the front desk limit" : "Our hours are 9 to 5.") : "SPECIALIST ANSWER"));
  const simple = await runAgentflow({ ...base, flowData: withKey(template("builtin-agent-handoff").flowData), question: "When are you open?" });
  assert.equal(simple.text, "Our hours are 9 to 5.");
  assert.ok(!ran(simple).includes("agent-2"));
  const handed = await runAgentflow({ ...base, flowData: withKey(template("builtin-agent-handoff").flowData), question: "I want a refund of 900 euros" });
  assert.equal(handed.text, "SPECIALIST ANSWER");
  assert.match(calls.at(-1).input, /I want a refund of 900 euros/);
  assert.match(calls.at(-1).input, /refund above the front desk limit/);
});

test("SQL agent: a WITH query that changes data is refused too", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async () => ({ sql: "WITH gone AS (DELETE FROM users RETURNING *) SELECT * FROM gone" }) }));
  fakeModel(t, () => "unused");
  const requests = [];
  await runAgentflow({ ...base, flowData: sqlFlow(), question: "Clean up", runCode, httpRequest: async (request) => { requests.push(request); return "{}"; } });
  assert.equal(requests.length, 0);
});

test("SQL agent: ordinary reads that use words like replace or offset still run", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", () => ({ invoke: async () => ({ sql: "SELECT replace(name, 'a', 'b') AS settled_name FROM users ORDER BY created_at LIMIT 5 OFFSET 5;" }) }));
  fakeModel(t, () => "done");
  const requests = [];
  await runAgentflow({ ...base, flowData: sqlFlow(), question: "Names", runCode, httpRequest: async (request) => { requests.push(request); return JSON.stringify({ rows: [] }); } });
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(requests[0].body).query, "SELECT replace(name, 'a', 'b') AS settled_name FROM users ORDER BY created_at LIMIT 5 OFFSET 5");
});
