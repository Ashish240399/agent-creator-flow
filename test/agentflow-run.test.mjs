import test from "node:test";
import assert from "node:assert/strict";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";
import { mcpActionName } from "../src/lib/agentflow/tool-names.ts";

function node(id, nodeType, config = {}) {
  return { id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { nodeType, label: id, config } };
}

test("flow carries retrieved PDF text through custom and MCP tool steps", async () => {
  const calls = [];
  const checkpoints = [];
  const flowData = {
    nodes: [
      node("start", "start", { flowState: [] }),
      node("retriever", "retriever", { storeIds: ["store-a"], query: "{{ question }}" }),
      node("custom", "tool", { toolId: "custom-tool", arguments: '{"question":"{{ question }}"}' }),
      node("mcp", "tool", { toolId: "mcp-tool", arguments: '{"question":"{{ question }}"}' }),
      node("reply", "directReply", { message: "{{ retriever.output }}\n{{ custom.output }}\n{{ mcp.output }}" }),
    ],
    edges: [
      { source: "start", target: "retriever" },
      { source: "retriever", target: "custom" },
      { source: "custom", target: "mcp" },
      { source: "mcp", target: "reply" },
    ],
  };
  const result = await runAgentflow({
    flowId: "flow-a", flowData, question: "What is the refund policy?", chatId: "chat-a", sessionId: "session-a", history: [],
    retrieveChunks: async (storeIds, query) => {
      assert.deepEqual(storeIds, ["store-a"]); assert.equal(query, "What is the refund policy?");
      return [{ storeId: "store-a", documentId: "pdf-a", name: "policy.pdf", index: 0, text: "Refunds are allowed within 30 days.", score: 1 }];
    },
    toolActions: {
      "custom-tool": [{ name: "lookup_policy", description: "Lookup", parameters: { type: "object" }, invoke: async (args) => { calls.push(["custom", args]); return "Custom tool: policy active"; } }],
      "mcp-tool": [{ name: "mcp_lookup", description: "MCP lookup", parameters: { type: "object" }, invoke: async (args) => { calls.push(["mcp", args]); return "MCP tool: order found"; } }],
    },
    onCheckpoint: async (snapshot) => { checkpoints.push(snapshot); },
  });
  assert.match(result.text, /policy\.pdf/);
  assert.match(result.text, /30 days/);
  assert.match(result.text, /Custom tool: policy active/);
  assert.match(result.text, /MCP tool: order found/);
  assert.deepEqual(calls.map(([name]) => name), ["custom", "mcp"]);
  assert.deepEqual(result.executed.find((event) => event.nodeId === "retriever").sources, [{ documentId: "pdf-a", name: "policy.pdf", chunk: 1 }]);
  assert.deepEqual(result.executed.find((event) => event.nodeId === "mcp").usedTools, ["mcp_lookup"]);
  assert.equal(checkpoints.at(-1).status, "FINISHED");
});

test("Agent grounds an answer in PDF text and calls custom and MCP actions", async (t) => {
  const mcpName = mcpActionName("remote", "lookup");
  const actionCalls = [];
  let modelRounds = 0;
  t.mock.method(ChatOpenAI.prototype, "bindTools", (definitions) => {
    assert.deepEqual(definitions.map((item) => item.function.name), ["lookup_policy", mcpName]);
    return {
      invoke: async (messages) => {
        modelRounds += 1;
        assert.match(String(messages[0].content), /policy\.pdf/);
        assert.match(String(messages[0].content), /Refunds are allowed within 30 days/);
        if (modelRounds === 1) return new AIMessage({ content: "", tool_calls: [
          { id: "call_custom", name: "lookup_policy", args: { id: "A" } },
          { id: "call_mcp", name: mcpName, args: { id: "A" } },
        ] });
        assert.equal(messages.filter((message) => message instanceof ToolMessage).length, 2);
        return new AIMessage("According to policy.pdf, refunds are allowed within 30 days. The custom tool confirmed the policy, and the MCP tool found the order.");
      },
    };
  });
  const flowData = {
    nodes: [
      node("start", "start", { flowState: [] }),
      node("agent", "agent", { model: "gpt-6-luna", credentialId: "cred", systemPrompt: "Answer using the attached policy.", inputMessage: "{{ input }}", storeIds: ["store-a"], toolIds: ["custom-tool", "mcp-tool"] }),
    ],
    edges: [{ source: "start", target: "agent" }],
  };
  const result = await runAgentflow({
    flowId: "flow-a", flowData, question: "Can order A be refunded?", chatId: "chat-a", sessionId: "session-a", history: [],
    credentials: { cred: { provider: "openai", apiKey: "test-key" } },
    retrieveChunks: async () => [{ storeId: "store-a", documentId: "pdf-a", name: "policy.pdf", index: 0, text: "Refunds are allowed within 30 days.", score: 1 }],
    toolActions: {
      "custom-tool": [{ name: "lookup_policy", description: "Policy lookup", parameters: { type: "object" }, invoke: async (args) => { actionCalls.push(["custom", args]); return "Policy confirmed"; } }],
      "mcp-tool": [{ name: mcpName, description: "Order lookup", parameters: { type: "object" }, invoke: async (args) => { actionCalls.push(["mcp", args]); return "Order found"; } }],
    },
  });
  assert.equal(modelRounds, 2);
  assert.deepEqual(actionCalls.map(([name]) => name), ["custom", "mcp"]);
  assert.match(result.text, /policy\.pdf/);
  assert.deepEqual(result.executed.at(-1).usedTools, ["lookup_policy", mcpName]);
  assert.deepEqual(result.executed.at(-1).sources, [{ documentId: "pdf-a", name: "policy.pdf", chunk: 1 }]);
});
