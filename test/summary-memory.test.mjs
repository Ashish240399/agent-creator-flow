import test from "node:test";
import assert from "node:assert/strict";
import { ChatOpenAI } from "@langchain/openai";
import { runAgentflow, splitForSummaryBuffer } from "../src/lib/agentflow/engine.ts";

const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { label: id, nodeType, config } });
const flow = (memory) => ({
  nodes: [node("start-1", "start"), node("agent-1", "agent", { model: "gpt-6-luna", credentialId: "key", systemPrompt: "Help.", ...memory })],
  edges: [{ id: "e1", source: "start-1", target: "agent-1" }],
});
const turn = (n, size = 40) => [{ role: "user", content: `question ${n} `.padEnd(size, "q") }, { role: "assistant", content: `answer ${n} `.padEnd(size, "a") }];
const history = [...turn(1), ...turn(2), ...turn(3)];
const base = { flowId: "f", chatId: "c", sessionId: "s", question: "And now?", history, credentials: { key: { provider: "openai", apiKey: "sk-test" } } };

function fakeModel(t) {
  const calls = [];
  t.mock.method(ChatOpenAI.prototype, "stream", async function (messages) {
    calls.push(messages.map((message) => ({ type: message._getType(), content: String(message.content) })));
    const summarizing = String(messages[0].content).startsWith("Summarize the conversation");
    return (async function* () { yield { content: summarizing ? "They discussed questions 1 to N." : "Reply." }; })();
  });
  return calls;
}

test("splitForSummaryBuffer keeps recent whole turns within the limit", () => {
  // Each message is about 10 tokens.
  assert.deepEqual(splitForSummaryBuffer(history, 25).recent.map((item) => item.content.slice(0, 10)), ["question 3", "answer 3 a"]);
  // Room for one message only: a lone reply without its question is not kept.
  assert.deepEqual(splitForSummaryBuffer(history, 15).recent, []);
  const { older, recent } = splitForSummaryBuffer(history, 40);
  assert.equal(older.length, 2);
  assert.deepEqual(recent.map((item) => item.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual(splitForSummaryBuffer(history, 10_000).older, []);
  assert.equal(splitForSummaryBuffer(history, 1).recent.length, 0);
});

test("summary memory replaces earlier turns with a summary in the system prompt", async (t) => {
  const calls = fakeModel(t);
  const result = await runAgentflow({ ...base, flowData: flow({ memoryType: "conversationSummary" }) });
  assert.equal(result.text, "Reply.");
  assert.equal(calls.length, 2);
  assert.match(calls[0][1].content, /User: question 1[\s\S]*Assistant: answer 3/);
  const answer = calls[1];
  assert.match(answer[0].content, /Summary of the conversation so far:\nThey discussed questions 1 to N\./);
  assert.deepEqual(answer.slice(1).map((message) => message.content), ["And now?"], "no raw turns are sent");
});

test("summary buffer sends recent turns as they are and summarizes only older ones", async (t) => {
  const calls = fakeModel(t);
  await runAgentflow({ ...base, flowData: flow({ memoryType: "conversationSummaryBuffer", maxTokenLimit: 100 }) });
  // A limit under 100 is raised to the default 2,000, so everything fits and nothing is summarized.
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 8);

  const long = [...turn(1, 300), ...turn(2, 300), ...turn(3, 300)];
  calls.length = 0;
  await runAgentflow({ ...base, history: long, flowData: flow({ memoryType: "conversationSummaryBuffer", maxTokenLimit: 160 }) });
  assert.equal(calls.length, 2);
  assert.match(calls[0][1].content, /question 1[\s\S]*answer 2/);
  assert.doesNotMatch(calls[0][1].content, /question 3/);
  const answer = calls[1];
  assert.match(answer[0].content, /Summary of the conversation so far/);
  assert.deepEqual(answer.slice(1).map((message) => message.content.slice(0, 10)), ["question 3", "answer 3 a", "And now?"]);
});

test("no summary call without history, or with memory off", async (t) => {
  const calls = fakeModel(t);
  await runAgentflow({ ...base, history: [], flowData: flow({ memoryType: "conversationSummary" }) });
  await runAgentflow({ ...base, flowData: flow({ memoryType: "conversationSummary", memory: false }) });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.length === 2));
});
