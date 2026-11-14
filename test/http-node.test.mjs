import test from "node:test";
import assert from "node:assert/strict";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";
import { formatHttpResponse } from "../src/lib/agentflow/http-response.ts";

const bytes = (text) => Buffer.from(text, "utf8");

test("a 2xx JSON response is returned as compact JSON, text as text", () => {
  assert.equal(formatHttpResponse({ status: 200, ok: true, bytes: bytes('{ "a": 1 }') }, {}), '{"a":1}');
  assert.equal(formatHttpResponse({ status: 200, ok: true, bytes: bytes("plain") }, {}), "plain");
  assert.equal(formatHttpResponse({ status: 200, ok: true, bytes: bytes("hi") }, { responseType: "base64" }), "aGk=");
});

test("an error response fails the run by default", () => {
  assert.throws(() => formatHttpResponse({ status: 500, ok: false, bytes: bytes("boom") }, {}), { status: 502, message: "HTTP node returned 500" });
});

test("with errorResponses: continue, an error response becomes output the flow can branch on", () => {
  const json = JSON.parse(formatHttpResponse({ status: 400, ok: false, bytes: bytes('{"detail":"column nme does not exist"}') }, { errorResponses: "continue" }));
  assert.deepEqual(json, { error: "HTTP 400", status: 400, body: { detail: "column nme does not exist" } });
  const text = JSON.parse(formatHttpResponse({ status: 503, ok: false, bytes: bytes("x".repeat(10_000)) }, { errorResponses: "continue" }));
  assert.equal(text.status, 503);
  assert.equal(text.body.length, 4000, "a long error body is cut to 4000 characters");
});

test("the HTTP node passes its error setting to the request", async () => {
  const seen = [];
  const node = (id, nodeType, config) => ({ id, position: { x: 0, y: 0 }, data: { nodeType, label: id, config } });
  const flowData = {
    nodes: [node("start", "start", {}), node("http", "http", { method: "GET", url: "https://api.example.com/x", headers: "{}", errorResponses: "continue" })],
    edges: [{ source: "start", target: "http" }],
  };
  await runAgentflow({ flowId: "f", chatId: "c", sessionId: "s", history: [], flowData, question: "q", httpRequest: async (request) => { seen.push(request.errorResponses); return "{}"; } });
  flowData.nodes[1].data.config.errorResponses = undefined;
  await runAgentflow({ flowId: "f", chatId: "c", sessionId: "s", history: [], flowData, question: "q", httpRequest: async (request) => { seen.push(request.errorResponses); return "{}"; } });
  assert.deepEqual(seen, ["continue", "fail"]);
});
