import test from "node:test";
import assert from "node:assert/strict";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";
import { buildHttpRequest, runAgentflow } from "../src/lib/agentflow/engine.ts";
import { createChatModel } from "../src/lib/agentflow/models.ts";
import { collectFlowIssues } from "../src/lib/agentflow/nodes.ts";

function node(id, nodeType, config = {}, extra = {}) {
  return { id, type: "agentFlowNode", position: { x: 0, y: 0 }, ...extra, data: { nodeType, label: id, config } };
}

const base = { flowId: "flow", chatId: "chat", sessionId: "session", history: [] };
const errors = (flow) => collectFlowIssues(flow).filter((issue) => issue.severity === "error").map((issue) => issue.message);

test("Iteration runs its children once per item and returns an array", async () => {
  const flowData = {
    nodes: [
      node("start", "start", { flowState: [] }),
      node("loop", "iteration", { arrayInput: '["apples","pears"]' }),
      node("upper", "directReply", { message: "#{{ $iteration.index }} {{ $iteration }}" }, { parentId: "loop" }),
      node("tag", "directReply", { message: "[{{ input }}]" }, { parentId: "loop" }),
      node("reply", "directReply", { message: "Done: {{ loop.output }}" }),
      node("note", "stickyNote", { text: "Explains the flow" }),
    ],
    edges: [
      { source: "start", target: "loop" },
      { source: "upper", target: "tag" },
      { source: "loop", target: "reply" },
    ],
  };
  assert.deepEqual(errors(flowData), []);
  const tokens = [];
  const result = await runAgentflow({ ...base, flowData, question: "go", onToken: (token) => tokens.push(token) });
  assert.equal(result.text, 'Done: ["[#0 apples]","[#1 pears]"]');
  // Children do not stream to the user; only the final reply does.
  assert.deepEqual(tokens, [result.text]);
  const childSteps = result.executed.filter((event) => event.parentNodeId === "loop" && event.status === "FINISHED");
  assert.deepEqual(childSteps.map((event) => [event.nodeId, event.iterationIndex]), [["upper", 0], ["tag", 0], ["upper", 1], ["tag", 1]]);
  assert.ok(!result.executed.some((event) => event.nodeId === "note"));
});

test("Iteration items can be objects read by path", async () => {
  const flowData = {
    nodes: [
      node("start", "start", { flowState: [{ key: "people", value: '[{"name":"Ada"},{"name":"Lin"}]' }] }),
      node("each", "iteration", { arrayInput: "{{ $flow.state.people }}" }),
      node("greet", "directReply", { message: "Hi {{ $iteration.name }}" }, { parentId: "each" }),
    ],
    edges: [{ source: "start", target: "each" }],
  };
  const result = await runAgentflow({ ...base, flowData, question: "go" });
  assert.equal(result.text, '["Hi Ada","Hi Lin"]');
});

test("Iteration rejects input that is not a JSON array", async () => {
  const flowData = {
    nodes: [node("start", "start"), node("each", "iteration", { arrayInput: "{{ question }}" }), node("child", "directReply", { message: "x" }, { parentId: "each" })],
    edges: [{ source: "start", target: "each" }],
  };
  await assert.rejects(runAgentflow({ ...base, flowData, question: "not json" }), /JSON array/);
});

test("validator blocks nested iterations, empty iterations and edges across the container", () => {
  const nested = {
    nodes: [node("start", "start"), node("outer", "iteration", { arrayInput: "[]" }), node("inner", "iteration", { arrayInput: "[]" }, { parentId: "outer" })],
    edges: [{ source: "start", target: "outer" }],
  };
  assert.ok(errors(nested).some((message) => /cannot sit inside another Iteration/.test(message)));
  assert.ok(errors(nested).some((message) => /drag at least one node inside/.test(message)));

  const crossing = {
    nodes: [node("start", "start"), node("each", "iteration", { arrayInput: "[]" }), node("child", "directReply", { message: "x" }, { parentId: "each" })],
    edges: [{ source: "start", target: "each" }, { source: "start", target: "child" }],
  };
  assert.ok(errors(crossing).some((message) => /cannot cross the edge of an Iteration/.test(message)));
});

test("HTTP node builds query parameters, credential headers and form bodies", () => {
  const ctx = {
    flowId: "f", chatId: "c", sessionId: "s", question: "refund", history: [], state: {}, vars: { REGION: "eu" }, toolActions: {}, outputs: new Map(),
    credentials: {
      bearer: { provider: "httpBearer", apiKey: "t0k", fields: { token: "t0k" } },
      basic: { provider: "httpBasic", apiKey: "", fields: { username: "ada", password: "pw" } },
      header: { provider: "httpApiKey", apiKey: "k", fields: { headerName: "X-Api-Key", apiKey: "k" } },
      model: { provider: "openai", apiKey: "sk", fields: { apiKey: "sk" } },
    },
  };
  const get = buildHttpRequest({ method: "GET", url: "https://api.example.com/search", queryParams: [{ key: "q", value: "{{ question }}" }, { key: "region", value: "{{ $vars.REGION }}" }], credentialId: "bearer", responseType: "text" }, ctx, "");
  assert.equal(get.url, "https://api.example.com/search?q=refund&region=eu");
  assert.equal(get.headers.Authorization, "Bearer t0k");
  assert.equal(get.body, undefined);
  assert.equal(get.responseType, "text");

  const form = buildHttpRequest({ method: "POST", url: "https://api.example.com/form", bodyType: "formUrlEncoded", formBody: [{ key: "topic", value: "{{ question }}" }], credentialId: "basic" }, ctx, "");
  assert.equal(form.body, "topic=refund");
  assert.equal(form.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(form.headers.Authorization, `Basic ${Buffer.from("ada:pw").toString("base64")}`);

  const json = buildHttpRequest({ method: "PUT", url: "https://api.example.com/x", bodyType: "json", body: '{"q":"{{ question }}"}', credentialId: "header" }, ctx, "");
  assert.equal(json.body, '{"q":"refund"}');
  assert.equal(json.headers["X-Api-Key"], "k");
  assert.equal(json.responseType, "json");

  assert.throws(() => buildHttpRequest({ method: "POST", url: "https://api.example.com/x", body: "not json" }, ctx, ""), /valid JSON/);
  assert.throws(() => buildHttpRequest({ method: "GET", url: "https://api.example.com/x", credentialId: "model" }, ctx, ""), /bearer, basic or API key/);
});

test("LLM node returns structured JSON that later nodes read by field", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", (schema) => {
    assert.deepEqual(schema.required, ["sentiment", "score"]);
    assert.deepEqual(schema.properties.sentiment.enum, ["positive", "negative"]);
    return { invoke: async () => ({ sentiment: "positive", score: 0.9 }) };
  });
  const flowData = {
    nodes: [
      node("start", "start"),
      node("classify", "llm", { model: "gpt-6-luna", credentialId: "cred", structuredOutput: [{ key: "sentiment", type: "enum", enumValues: "positive, negative" }, { key: "score", type: "number" }] }),
      node("reply", "directReply", { message: "Sentiment: {{ classify.output.sentiment }}" }),
    ],
    edges: [{ source: "start", target: "classify" }, { source: "classify", target: "reply" }],
  };
  const result = await runAgentflow({ ...base, flowData, question: "Love it", credentials: { cred: { provider: "openai", apiKey: "x" } } });
  assert.equal(result.executed.find((event) => event.nodeId === "classify").output, '{"sentiment":"positive","score":0.9}');
  assert.equal(result.text, "Sentiment: positive");
});

test("Agent can search documents through a knowledge tool and returns its sources", async (t) => {
  let rounds = 0;
  t.mock.method(ChatOpenAI.prototype, "bindTools", (definitions) => {
    assert.deepEqual(definitions.map((item) => item.function.name), ["search_knowledge"]);
    return {
      invoke: async (messages) => {
        rounds += 1;
        // Passages are not put in the system prompt in tool mode.
        assert.doesNotMatch(String(messages[0].content), /30 days/);
        if (rounds === 1) return new AIMessage({ content: "", tool_calls: [{ id: "call_1", name: "search_knowledge", args: { query: "refund window" } }] });
        assert.match(String(messages.find((message) => message instanceof ToolMessage).content), /30 days/);
        return new AIMessage("Refunds are allowed within 30 days (policy.pdf).");
      },
    };
  });
  const queries = [];
  const flowData = {
    nodes: [node("start", "start"), node("agent", "agent", { model: "gpt-6-luna", credentialId: "cred", storeIds: ["s"], knowledgeMode: "tool", topK: 3 })],
    edges: [{ source: "start", target: "agent" }],
  };
  const result = await runAgentflow({
    ...base, flowData, question: "How long do I have to return an item?",
    credentials: { cred: { provider: "openai", apiKey: "x" } },
    retrieveChunks: async (storeIds, query, topK) => { queries.push([storeIds, query, topK]); return [{ storeId: "s", documentId: "d", name: "policy.pdf", index: 2, text: "Refunds are allowed within 30 days.", score: 1 }]; },
  });
  assert.deepEqual(queries, [[["s"], "refund window", 3]]);
  assert.deepEqual(result.executed.at(-1).usedTools, ["search_knowledge"]);
  assert.deepEqual(result.executed.at(-1).sources, [{ documentId: "d", name: "policy.pdf", chunk: 3 }]);
});

test("model factory builds the selected provider and checks the credential type", () => {
  const anthropic = createChatModel({ config: { provider: "anthropic", model: "claude-sonnet-5-5", credentialId: "a" }, credentials: { a: { provider: "anthropic", apiKey: "sk-ant" } }, maxTokens: 500 });
  assert.ok(anthropic instanceof ChatAnthropic);
  assert.throws(() => createChatModel({ config: { provider: "anthropic", credentialId: "o" }, credentials: { o: { provider: "openai", apiKey: "sk" } }, maxTokens: 500 }), /Anthropic credential/);
  assert.throws(() => createChatModel({ config: { provider: "azureOpenai", credentialId: "z" }, credentials: { z: { provider: "azureOpenai", apiKey: "k", fields: { apiKey: "k" } } }, maxTokens: 500 }), /instance name/);
});
