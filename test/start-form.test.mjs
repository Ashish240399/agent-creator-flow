import test from "node:test";
import assert from "node:assert/strict";
import { ChatOpenAI } from "@langchain/openai";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo({ workspaces: ["ws-s"] });
process.env.ALLOW_SERVER_MODEL_KEYS = "true";
process.env.OPENAI_API_KEY = "sk-test";

const { checkFormValues, formDefinitionIssues, formQuestion, startFormOf } = await import("../src/lib/agentflow/start-form.ts");
const { collectFlowIssues } = await import("../src/lib/agentflow/nodes.ts");
const { runAgentflow } = await import("../src/lib/agentflow/engine.ts");
const { DEFAULT_FLOW_CONFIG } = await import("../src/lib/agentflow/flow-config.ts");
const { predictionRequestSchema, prepareFlowRun } = await import("../src/lib/server/flow-runner.ts");

const fields = [
  { name: "company", label: "Company", type: "string", required: true },
  { name: "seats", label: "Seats", type: "number" },
  { name: "plan", label: "Plan", type: "options", options: ["Basic", "Pro"], required: true },
  { name: "trial", label: "Wants a trial", type: "boolean" },
];
const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { label: id, nodeType, config } });
const flowData = (startConfig = { inputType: "form", formTitle: "Quote", formFields: fields }) => ({
  nodes: [node("start-1", "start", startConfig), node("reply-1", "directReply", { message: "Quote for {{ $form.company }}: {{ $form.seats }} seats on {{ $form.plan }}, trial {{ $form.trial }}. Missing: [{{ $form.nothing }}]" })],
  edges: [{ id: "e1", source: "start-1", target: "reply-1" }],
});
const form = startFormOf(flowData());

test("a Start node set to a form exposes it; a chat Start does not", () => {
  assert.equal(form.title, "Quote");
  assert.deepEqual(form.fields.map((field) => field.type), ["string", "number", "options", "boolean"]);
  assert.equal(startFormOf(flowData({})), null);
});

test("form definitions are validated", () => {
  assert.deepEqual(formDefinitionIssues(form), []);
  const bad = startFormOf(flowData({ inputType: "form", formFields: [{ name: "1st", label: "First" }, { name: "a", label: "A" }, { name: "a", label: "Again" }, { name: "pick", label: "Pick", type: "options" }] }));
  const issues = formDefinitionIssues(bad);
  assert.equal(issues.length, 3);
  assert.match(issues[0], /"First" needs a name/);
  assert.match(issues[1], /two form fields are named "a"/);
  assert.match(issues[2], /"Pick" needs at least one option/);
  assert.match(formDefinitionIssues({ title: "", description: "", fields: [] })[0], /at least one form field/);
  const flowIssues = collectFlowIssues(flowData({ inputType: "form", formFields: [] }));
  assert.ok(flowIssues.some((issue) => issue.severity === "error" && /at least one form field/.test(issue.message)));
});

test("answers are checked and typed", () => {
  assert.deepEqual(checkFormValues(form, { company: " Acme ", seats: "12", plan: "Pro", trial: "true", extra: "ignored" }), { company: "Acme", seats: 12, plan: "Pro", trial: true });
  assert.deepEqual(checkFormValues(form, { company: "Acme", plan: "Basic" }), { company: "Acme", plan: "Basic", trial: false });
  assert.throws(() => checkFormValues(form, { plan: "Pro" }), /Fill in Company/);
  assert.throws(() => checkFormValues(form, { company: "A", plan: "Gold" }), /Plan must be one of: Basic, Pro/);
  assert.throws(() => checkFormValues(form, { company: "A", plan: "Pro", seats: "many" }), /Seats must be a number/);
  assert.throws(() => checkFormValues(form, { company: "A", plan: "Pro", trial: "maybe" }), /true or false/);
  assert.equal(formQuestion(form, { company: "Acme", plan: "Pro", trial: false }), "Company: Acme\nPlan: Pro\nWants a trial: No");
});

test("steps read answers as {{ $form.name }}", async () => {
  const result = await runAgentflow({ flowId: "f", chatId: "c", sessionId: "s", history: [], question: "Company: Acme", flowData: flowData(), form: { company: "Acme", seats: 3, plan: "Pro", trial: true } });
  assert.equal(result.text, "Quote for Acme: 3 seats on Pro, trial true. Missing: []");
});

function access(data = flowData()) {
  return { flow: { id: "flow-s", name: "S", flowData: data }, config: DEFAULT_FLOW_CONFIG, workspaceId: "ws-s", internal: false, corsHeaders: {} };
}

test("flow runner: a form flow runs from form answers and stores them as the question", async () => {
  collections.clear();
  const input = predictionRequestSchema.parse({ form: { company: "Acme", seats: 5, plan: "Basic" } });
  const result = await (await prepareFlowRun(access(), input)).run();
  assert.equal(result.text, "Quote for Acme: 5 seats on Basic, trial false. Missing: []");
  assert.equal(result.question, "Company: Acme\nSeats: 5\nPlan: Basic\nWants a trial: No");
  assert.equal(collections.get("chat_messages").docs[0].content, result.question);
});

test("flow runner: a form flow needs form answers, and a chat flow needs a question", async () => {
  await assert.rejects(prepareFlowRun(access(), predictionRequestSchema.parse({ question: "hi" })), /starts with a form/);
  await assert.rejects(prepareFlowRun(access(), predictionRequestSchema.parse({ form: { company: "Acme" } })), /Fill in Plan/);
  await assert.rejects(prepareFlowRun(access(flowData({})), predictionRequestSchema.parse({ form: { company: "Acme" } })), /Send a question/);
  assert.throws(() => predictionRequestSchema.parse({}), /Send a question/);
});

test("flow runner: answers survive a pause for human input", async (t) => {
  collections.clear();
  t.mock.method(ChatOpenAI.prototype, "stream", async () => (async function* () { yield { content: "x" }; })());
  const paused = {
    nodes: [node("start-1", "start", { inputType: "form", formFields: fields }), node("human-1", "humanInput", { description: "Approve?" }), node("reply-1", "directReply", { message: "Approved for {{ $form.company }}" })],
    edges: [{ id: "e1", source: "start-1", target: "human-1" }, { id: "e2", source: "human-1", sourceHandle: "proceed", target: "reply-1" }],
  };
  const first = await (await prepareFlowRun(access(paused), predictionRequestSchema.parse({ form: { company: "Acme", plan: "Pro" } }))).run();
  assert.ok(first.action, "the run paused");
  const done = await (await prepareFlowRun(access(paused), predictionRequestSchema.parse({ chatId: first.chatId, humanInput: { type: "proceed" } }))).run();
  assert.equal(done.text, "Approved for Acme");
});
