import test from "node:test";
import assert from "node:assert/strict";
import { createChatModel } from "../src/lib/agentflow/models.ts";
import { collectFlowIssues } from "../src/lib/agentflow/nodes.ts";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";

const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { nodeType, label: id, config } });
const flow = { nodes: [node("start", "start"), node("agent", "agent", { model: "gpt-6-luna" })], edges: [{ source: "start", target: "agent" }] };

function withEnv(t, values) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
}

test("model nodes must use the workspace's own key by default", async (t) => {
  withEnv(t, { ALLOW_SERVER_MODEL_KEYS: undefined, OPENAI_API_KEY: "sk-server" });
  assert.ok(collectFlowIssues(flow, { requireCredentials: true }).some((issue) => /select your own model API key/.test(issue.message)));
  assert.ok(!collectFlowIssues(flow).some((issue) => /own model API key/.test(issue.message)));
  // The server's key is not used even though it is set.
  assert.throws(() => createChatModel({ config: { provider: "openai" }, credentials: {}, maxTokens: 100 }), /Add your own OpenAI API key/);
  await assert.rejects(runAgentflow({ flowId: "f", chatId: "c", sessionId: "s", history: [], flowData: flow, question: "hi" }), /select your own model API key/);
  // A workspace credential works.
  assert.ok(createChatModel({ config: { provider: "openai", credentialId: "mine" }, credentials: { mine: { provider: "openai", apiKey: "sk-user" } }, maxTokens: 100 }));
});

test("the server key is only a fallback in development with ALLOW_SERVER_MODEL_KEYS=true", (t) => {
  withEnv(t, { ALLOW_SERVER_MODEL_KEYS: "true", OPENAI_API_KEY: "sk-server", NODE_ENV: "development", VERCEL: undefined });
  assert.ok(createChatModel({ config: { provider: "openai" }, credentials: {}, maxTokens: 100 }));
});

test("production never uses the server's model key, even with ALLOW_SERVER_MODEL_KEYS=true", (t) => {
  withEnv(t, { ALLOW_SERVER_MODEL_KEYS: "true", OPENAI_API_KEY: "sk-server", NODE_ENV: "production", VERCEL: undefined });
  assert.throws(() => createChatModel({ config: { provider: "openai" }, credentials: {}, maxTokens: 100 }), /Add your own OpenAI API key/);
  process.env.NODE_ENV = "development";
  process.env.VERCEL = "1";
  assert.throws(() => createChatModel({ config: { provider: "openai" }, credentials: {}, maxTokens: 100 }), /Add your own OpenAI API key/);
});
