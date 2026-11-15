import test from "node:test";
import assert from "node:assert/strict";
import { ChatOpenAI } from "@langchain/openai";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo({ workspaces: ["ws-f"] });
process.env.ALLOW_SERVER_MODEL_KEYS = "true";
process.env.OPENAI_API_KEY = "sk-test";

const { followUpModelNode, generateFollowUps, parseFollowUps } = await import("../src/lib/agentflow/follow-ups.ts");
const { DEFAULT_FLOW_CONFIG, readFlowConfig } = await import("../src/lib/agentflow/flow-config.ts");
const { predictionRequestSchema, prepareFlowRun } = await import("../src/lib/server/flow-runner.ts");

const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { label: id, nodeType, config } });
const flowData = {
  nodes: [node("start-1", "start"), node("agent-1", "agent", { model: "gpt-6-luna", systemPrompt: "Help." }), node("llm-1", "llm", { model: "gpt-6-luna" })],
  edges: [{ id: "e1", source: "start-1", target: "agent-1" }],
};

/** Answers each model call in turn: the flow's answer first, then the follow-ups. */
function fakeModel(t, replies) {
  const calls = [];
  t.mock.method(ChatOpenAI.prototype, "stream", async function (messages) {
    calls.push(messages.map((message) => String(message.content)));
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    return (async function* () { yield { content: reply }; })();
  });
  return calls;
}

test("parseFollowUps reads JSON or lines, tidies and caps at 3", () => {
  assert.deepEqual(parseFollowUps('```json\n["How do I pay?", "Can I cancel?"]\n```'), ["How do I pay?", "Can I cancel?"]);
  assert.deepEqual(parseFollowUps('Sure: ["a?", "b?", "c?", "d?"]'), ["a?", "b?", "c?"]);
  assert.deepEqual(parseFollowUps("1. What is next?\n- \"Where is it?\"\n\n* what is next?"), ["What is next?", "Where is it?"]);
  assert.deepEqual(parseFollowUps(""), []);
});

test("the chosen node writes them, or else the first Agent or LLM node", () => {
  assert.equal(followUpModelNode(flowData, "llm-1").id, "llm-1");
  assert.equal(followUpModelNode(flowData, "").id, "agent-1");
  assert.equal(followUpModelNode(flowData, "missing").id, "agent-1");
  assert.equal(followUpModelNode({ nodes: [node("start-1", "start")] }, ""), undefined);
});

test("follow-up prompts are off by default and old configs still read", () => {
  assert.deepEqual(DEFAULT_FLOW_CONFIG.followUpPrompts, { enabled: false, nodeId: "", instructions: "" });
  assert.equal(readFlowConfig({ chatFeedback: true }).followUpPrompts.enabled, false);
});

test("generateFollowUps sends the question, answer and instructions, and never throws", async (t) => {
  const calls = fakeModel(t, ['["Next?"]', new Error("model down")]);
  const base = { flowData, nodeId: "", instructions: "Only billing questions.", credentials: {}, question: "Price?", answer: "It costs $5." };
  assert.deepEqual(await generateFollowUps(base), ["Next?"]);
  assert.match(calls[0][0], /^Only billing questions\.\nReply with only a JSON array/);
  assert.match(calls[0][1], /User asked:\nPrice\?[\s\S]*Assistant answered:\nIt costs \$5\./);
  assert.deepEqual(await generateFollowUps(base), [], "a failing model gives no suggestions");
  assert.deepEqual(await generateFollowUps({ ...base, answer: " " }), [], "no answer, no call");
  assert.equal(calls.length, 2);
});

function access(followUpPrompts) {
  return { flow: { id: "flow-f", name: "F", flowData }, config: { ...DEFAULT_FLOW_CONFIG, followUpPrompts }, workspaceId: "ws-f", internal: false, corsHeaders: {} };
}

test("flow runner: suggestions come back with the answer and are stored on it", async (t) => {
  collections.clear();
  const calls = fakeModel(t, ["The answer.", '["Tell me more", "Why?"]']);
  const prepared = await prepareFlowRun(access({ enabled: true, nodeId: "", instructions: "" }), predictionRequestSchema.parse({ question: "Hi" }));
  const result = await prepared.run();
  assert.equal(result.text, "The answer.");
  assert.deepEqual(result.followUpPrompts, ["Tell me more", "Why?"]);
  assert.equal(calls.length, 2);
  const answer = collections.get("chat_messages").docs.find((item) => item.role === "apiMessage");
  assert.deepEqual(answer.followUpPrompts, ["Tell me more", "Why?"]);
});

test("flow runner: no extra model call when follow-up prompts are off", async (t) => {
  collections.clear();
  const calls = fakeModel(t, ["The answer."]);
  const result = await (await prepareFlowRun(access({ enabled: false, nodeId: "", instructions: "" }), predictionRequestSchema.parse({ question: "Hi" }))).run();
  assert.equal(result.followUpPrompts, undefined);
  assert.equal(calls.length, 1);
});
