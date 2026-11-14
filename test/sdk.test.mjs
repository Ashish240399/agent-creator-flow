import test from "node:test";
import assert from "node:assert/strict";
import { AgentCreatorClient, AgentCreatorError, collectText } from "../packages/sdk/src/index.ts";

function sse(frames) {
  const encoder = new TextEncoder();
  const text = frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  // Split mid-frame to prove the parser buffers across chunks.
  const middle = Math.floor(text.length / 2);
  return new ReadableStream({ start(controller) { controller.enqueue(encoder.encode(text.slice(0, middle))); controller.enqueue(encoder.encode(text.slice(middle))); controller.close(); } });
}

test("createPrediction sends the key and returns the JSON answer", async () => {
  const calls = [];
  const client = new AgentCreatorClient({
    baseUrl: "https://agents.test/",
    apiKey: "ac_secret",
    fetch: async (url, init) => { calls.push({ url, init }); return Response.json({ text: "Hi", chatId: "c1", action: undefined }); },
  });
  const result = await client.createPrediction({ flowId: "flow 1", question: "Hello", overrideConfig: { sessionId: "s1" } });
  assert.equal(result.text, "Hi");
  assert.equal(calls[0].url, "https://agents.test/api/v1/prediction/flow%201");
  assert.equal(calls[0].init.headers.Authorization, "Bearer ac_secret");
  assert.deepEqual(JSON.parse(calls[0].init.body), { question: "Hello", overrideConfig: { sessionId: "s1" }, streaming: false });
});

test("streaming resolves to an async iterator of events", async () => {
  const client = new AgentCreatorClient({
    baseUrl: "https://agents.test",
    fetch: async () => new Response(sse([["start", { chatId: "c1" }], ["token", { token: "Hel" }], ["token", { token: "lo" }], ["action", { id: "a1", message: "Approve?" }], ["end", { chatId: "c1" }]]), { headers: { "Content-Type": "text/event-stream" } }),
  });
  const stream = await client.createPrediction({ flowId: "f", question: "Hi", streaming: true });
  const { text, action } = await collectText(stream);
  assert.equal(text, "Hello");
  assert.equal(action.id, "a1");
});

test("errors carry the HTTP status, and humanInput needs a chatId", async () => {
  const client = new AgentCreatorClient({ baseUrl: "https://agents.test", fetch: async () => Response.json({ message: "Missing or invalid API key" }, { status: 401 }) });
  await assert.rejects(client.createPrediction({ flowId: "f", question: "Hi" }), (error) => error instanceof AgentCreatorError && error.status === 401 && /API key/.test(error.message));
  await assert.rejects(client.createPrediction({ flowId: "f", humanInput: { type: "proceed" } }), /chatId/);
  await assert.rejects(client.createPrediction({ flowId: "f" }), /question/);
});
