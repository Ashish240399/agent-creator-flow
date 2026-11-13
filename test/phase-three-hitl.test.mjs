import test from "node:test";
import assert from "node:assert/strict";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";
import { collectFlowIssues } from "../src/lib/agentflow/nodes.ts";
import { runSandboxedCode } from "../src/lib/server/sandbox.ts";

const node = (id, nodeType, config = {}, extra = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { nodeType, label: id, config }, ...extra });
const base = { flowId: "flow-h", chatId: "chat-h", sessionId: "session-h", history: [] };
// Checkpoints are stored in MongoDB between requests, so tests pass them through JSON like the database does.
const stored = (value) => JSON.parse(JSON.stringify(value));

const approvalFlow = {
  nodes: [
    node("start", "start", { flowState: [{ key: "status", value: "draft" }] }),
    node("draft", "directReply", { message: "Draft for {{ question }}" }),
    node("review", "humanInput", { description: "Review: {{ input }}", proceedLabel: "Send", updateFlowState: [{ key: "status", value: "reviewed" }] }),
    node("sent", "directReply", { message: "Sent ({{ $flow.state.status }}): {{ input }}" }),
    node("cancelled", "directReply", { message: "Cancelled: {{ input }}" }),
  ],
  edges: [
    { source: "start", target: "draft" },
    { source: "draft", target: "review" },
    { source: "review", sourceHandle: "proceed", target: "sent" },
    { source: "review", sourceHandle: "reject", target: "cancelled" },
  ],
};

test("Human Input pauses the run and a stored checkpoint resumes it on either branch", async () => {
  const checkpoints = [];
  const first = await runAgentflow({ ...base, flowData: approvalFlow, question: "Q1", onCheckpoint: async (snapshot) => { checkpoints.push(snapshot.status); } });
  assert.equal(first.action.type, "humanInput");
  assert.equal(first.action.message, "Review: Draft for Q1");
  assert.deepEqual(first.action.buttons.map((button) => button.label), ["Send", "Reject"]);
  assert.equal(first.text, "Review: Draft for Q1");
  assert.equal(first.executed.at(-1).status, "WAITING");
  assert.equal(checkpoints.at(-1), "WAITING");
  const checkpoint = stored(first.checkpoint);

  await assert.rejects(runAgentflow({ ...base, flowData: approvalFlow, question: "Q1", resume: checkpoint }), /humanInput/);

  const proceeded = await runAgentflow({ ...base, flowData: approvalFlow, question: "Q1", resume: checkpoint, humanInput: { type: "proceed", feedback: "Looks good" } });
  assert.equal(proceeded.text, "Sent (reviewed): Looks good");
  assert.equal(proceeded.action, undefined);
  assert.deepEqual(proceeded.executed.map((event) => `${event.nodeId}:${event.status}`), ["start:FINISHED", "draft:FINISHED", "review:FINISHED", "sent:FINISHED"]);
  assert.equal(proceeded.executed.find((event) => event.nodeId === "review").branch, "proceed");

  const rejected = await runAgentflow({ ...base, flowData: approvalFlow, question: "Q1", resume: checkpoint, humanInput: { type: "reject" } });
  assert.equal(rejected.text, "Cancelled: Draft for Q1", "without feedback the previous output carries through");
});

test("Human Input is refused inside an Iteration and flagged by validation", () => {
  const flow = {
    nodes: [node("start", "start"), node("loop", "iteration", { arrayInput: "[1]" }), node("ask", "humanInput", {}, { parentId: "loop" })],
    edges: [{ source: "start", target: "loop" }],
  };
  assert.ok(collectFlowIssues(flow).some((issue) => issue.nodeId === "ask" && issue.severity === "error"));
});

function agentFlow(extra = {}) {
  return {
    nodes: [
      node("start", "start"),
      node("agent", "agent", { model: "gpt-6-luna", credentialId: "cred", toolIds: ["mail"], approvalToolIds: ["mail"], ...extra }),
    ],
    edges: [{ source: "start", target: "agent" }],
  };
}

test("an Agent pauses before a tool that needs approval and resumes from stored messages", async (t) => {
  let rounds = 0;
  let sawRejection = false;
  t.mock.method(ChatOpenAI.prototype, "bindTools", () => ({
    invoke: async (messages) => {
      rounds += 1;
      const toolMessages = messages.filter((message) => message instanceof ToolMessage);
      if (!toolMessages.length) return new AIMessage({ content: "", tool_calls: [{ id: "call_1", name: "send_email", args: { to: "a@example.com" } }] });
      sawRejection = /rejected/.test(String(toolMessages[0].content));
      return new AIMessage(sawRejection ? "OK, I did not send it." : `Done: ${toolMessages[0].content}`);
    },
  }));
  const sent = [];
  const options = () => ({
    ...base,
    flowData: agentFlow(),
    question: "Email Ann",
    credentials: { cred: { provider: "openai", apiKey: "test-key" } },
    toolActions: { mail: [{ name: "send_email", description: "Send", parameters: { type: "object" }, invoke: async (args) => { sent.push(args); return "sent"; } }] },
  });

  const paused = await runAgentflow(options());
  assert.equal(paused.action.type, "toolApproval");
  assert.deepEqual(paused.action.toolCalls, [{ id: "call_1", name: "send_email", args: { to: "a@example.com" } }]);
  assert.equal(sent.length, 0, "the tool does not run before approval");
  assert.equal(rounds, 1);
  const checkpoint = stored(paused.checkpoint);

  const approved = await runAgentflow({ ...options(), resume: checkpoint, humanInput: { type: "proceed" } });
  assert.equal(approved.text, "Done: sent");
  assert.deepEqual(sent, [{ to: "a@example.com" }]);
  assert.equal(rounds, 2, "the first model call is not repeated");
  assert.deepEqual(approved.executed.at(-1).toolCalls, [{ name: "send_email", args: { to: "a@example.com" }, output: "sent" }]);

  const rejected = await runAgentflow({ ...options(), resume: checkpoint, humanInput: { type: "reject", feedback: "Wrong person" } });
  assert.equal(rejected.text, "OK, I did not send it.");
  assert.ok(sawRejection);
  assert.equal(sent.length, 1, "a rejected call never runs");
  assert.equal(rejected.executed.at(-1).toolCalls[0].rejected, true);
});

test("Custom Function runs in the sandbox with the previous output, state and input variables", async () => {
  const flowData = {
    nodes: [
      node("start", "start", { flowState: [{ key: "total", value: "" }] }),
      node("code", "customFunction", {
        inputVariables: [{ key: "count", value: "3" }],
        code: "return { shout: $input.toUpperCase(), times: Number($count) * 2, session: $flow.sessionId, secret: $vars.REGION };",
        updateFlowState: [{ key: "total", value: "{{ output }}" }],
      }),
    ],
    edges: [{ source: "start", target: "code" }],
  };
  const result = await runAgentflow({
    ...base, flowData, question: "hi", vars: { REGION: "eu" },
    runCode: async (code, globals) => (await runSandboxedCode(code, globals)).output,
  });
  assert.deepEqual(JSON.parse(result.text), { shout: "HI", times: 6, session: "session-h", secret: "eu" });
  assert.equal(result.state.total, result.text);
  assert.ok(collectFlowIssues({ nodes: [node("start", "start"), node("c", "customFunction", { code: "" })], edges: [{ source: "start", target: "c" }] })
    .some((issue) => issue.nodeId === "c" && /code/.test(issue.message)));
});

test("assistant flows round-trip between the form and a Start to Agent flow", async () => {
  const { assistantAgentConfig, assistantFlowData, defaultAssistantConfig } = await import("../src/lib/agentflow/assistant.ts");
  const config = { ...defaultAssistantConfig("cred-1"), systemPrompt: "Help with orders.", toolIds: ["__calculator"] };
  const flowData = assistantFlowData(config, "Order helper");
  assert.deepEqual(collectFlowIssues(flowData, { requireCredentials: true }).filter((issue) => issue.severity === "error"), []);
  const read = assistantAgentConfig(flowData);
  assert.equal(read.label, "Order helper");
  assert.deepEqual(read.config, config);
  const edited = { ...flowData, nodes: [...flowData.nodes, node("reply", "directReply", { message: "x" })] };
  assert.equal(assistantAgentConfig(edited), null, "a flow changed on the canvas is not shown in the form");
});
