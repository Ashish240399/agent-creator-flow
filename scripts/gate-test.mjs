#!/usr/bin/env node
// Phase 3 gate test: a key-protected flow used the way an external web page's widget uses it, and a paused run
// resumed through the API. Runs against a live server and needs no model key: the flow uses a sandboxed
// Custom Function, a Human Input step and Direct Replies.
//
//   node scripts/gate-test.mjs                      full gate against http://localhost:3000
//   GATE_APP_URL=https://agents.example.com node scripts/gate-test.mjs
//   node scripts/gate-test.mjs --pause-only gate.json   stop after the run pauses and save its state
//   node scripts/gate-test.mjs --resume gate.json       resume that run (for example after restarting the server)
//
// It registers a throwaway account in the target database. Use a test deployment.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const APP = (process.env.GATE_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const PAGE_ORIGIN = process.env.GATE_PAGE_ORIGIN ?? "https://shop.example.test";
const EVIL_ORIGIN = "https://evil.example.test";
const args = process.argv.slice(2);
const pauseOnly = args[0] === "--pause-only" ? args[1] : undefined;
const resumeFile = args[0] === "--resume" ? args[1] : undefined;

let passed = 0;
async function step(name, run) {
  try {
    await run();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    console.log(`  FAIL ${name}`);
    throw error;
  }
}

async function call(path, { method = "GET", body, headers = {}, cookie } = {}) {
  const response = await fetch(`${APP}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, headers: response.headers, data };
}

/** Reads a server-sent event response into a list of { event, data }. */
async function readEvents(response) {
  const text = await response.text();
  return text.split("\n\n").filter((frame) => frame.trim()).map((frame) => {
    const event = /^event: (.*)$/m.exec(frame)?.[1];
    const data = /^data: (.*)$/m.exec(frame)?.[1];
    return { event, data: data ? JSON.parse(data) : undefined };
  });
}

const node = (id, nodeType, config, x) => ({ id, type: "agentFlowNode", position: { x, y: 200 }, data: { nodeType, label: id, config } });
const flowData = {
  nodes: [
    node("start", "start", { flowState: [] }, 0),
    node("draft", "customFunction", { inputVariables: [], code: "return 'Draft: ' + $input.toUpperCase();" }, 250),
    node("review", "humanInput", { description: "Approve this? {{ input }}", proceedLabel: "Send", rejectLabel: "Discard", enableFeedback: true }, 500),
    node("sent", "directReply", { message: "Sent with note: {{ input }}" }, 750),
    node("discarded", "directReply", { message: "Discarded." }, 750),
  ],
  edges: [
    { id: "e1", source: "start", target: "draft" },
    { id: "e2", source: "draft", target: "review" },
    { id: "e3", source: "review", sourceHandle: "proceed", target: "sent" },
    { id: "e4", source: "review", sourceHandle: "reject", target: "discarded" },
  ],
};

async function setUp() {
  const email = `gate-${randomBytes(6).toString("hex")}@example.test`;
  const register = await call("/api/auth/register", { method: "POST", body: { name: "Gate test", email, password: `Pw-${randomBytes(12).toString("hex")}` } });
  assert.equal(register.status, 201, `register: ${JSON.stringify(register.data)}`);
  const cookie = register.headers.get("set-cookie").split(";")[0];
  const flow = await call("/api/flows", { method: "POST", cookie, body: { name: "Gate approval flow", flowData } });
  assert.equal(flow.status, 201, `create flow: ${JSON.stringify(flow.data)}`);
  const key = await call("/api/apikeys", { method: "POST", cookie, body: { name: "Gate key" } });
  assert.equal(key.status, 201);
  const config = await call(`/api/flows/${flow.data.flow.id}/config`, {
    method: "PUT",
    cookie,
    body: { apiKeyId: key.data.key.id, allowedDomains: [PAGE_ORIGIN], chatbot: { title: "Gate bot" }, starterPrompts: ["Write a reply"], chatFeedback: true },
  });
  assert.equal(config.status, 200, `config: ${JSON.stringify(config.data)}`);
  return { cookie, flowId: flow.data.flow.id, apiKey: key.data.secret };
}

async function pause(ctx) {
  const widget = { Origin: PAGE_ORIGIN, Authorization: `Bearer ${ctx.apiKey}` };
  let chatId;
  let actionId;
  await step("widget's streamed request pauses at Human Input and returns action", async () => {
    const response = await fetch(`${APP}/api/v1/prediction/${ctx.flowId}`, {
      method: "POST",
      headers: { ...widget, "Content-Type": "application/json" },
      body: JSON.stringify({ question: "hello there", streaming: true, chatId: `gate-${randomBytes(4).toString("hex")}` }),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), PAGE_ORIGIN);
    const events = await readEvents(response);
    const action = events.find((item) => item.event === "action")?.data;
    assert.ok(action, `no action event in ${events.map((item) => item.event).join(",")}`);
    assert.equal(action.message, "Approve this? Draft: HELLO THERE", "the sandboxed Custom Function ran first");
    assert.deepEqual(action.buttons.map((button) => button.label), ["Send", "Discard"]);
    chatId = events.find((item) => item.event === "start").data.chatId;
    actionId = action.id;
  });
  await step("the paused run shows as WAITING in Executions", async () => {
    const list = await call(`/api/executions?flowId=${ctx.flowId}&state=WAITING`, { cookie: ctx.cookie });
    assert.equal(list.status, 200);
    assert.ok(list.data.executions.some((item) => item.chatId === chatId));
  });
  return { ...ctx, chatId, actionId };
}

async function resume(ctx) {
  // A backend call: the flow's key and no Origin header, as a server sends it. The domain list applies only to browsers.
  const api = { Authorization: `Bearer ${ctx.apiKey}` };
  await step("a backend without Origin still needs the right key", async () => {
    const wrong = await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: { Authorization: "Bearer ac_wrong" }, body: { chatId: ctx.chatId, humanInput: { type: "proceed" } } });
    assert.equal(wrong.status, 401);
  });
  await step("a stale action ID is refused with 409", async () => {
    const stale = await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: api, body: { chatId: ctx.chatId, humanInput: { type: "proceed", actionId: "not-the-action" } } });
    assert.equal(stale.status, 409);
  });
  await step("humanInput through the API resumes the paused run on the Proceed branch", async () => {
    const resumed = await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: api, body: { chatId: ctx.chatId, humanInput: { type: "proceed", feedback: "ship it", actionId: ctx.actionId } } });
    assert.equal(resumed.status, 200, JSON.stringify(resumed.data));
    assert.equal(resumed.data.text, "Sent with note: ship it");
    assert.equal(resumed.data.action, undefined);
  });
  await step("answering twice is refused: nothing is waiting", async () => {
    const again = await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: api, body: { chatId: ctx.chatId, humanInput: { type: "proceed" } } });
    assert.equal(again.status, 409);
  });
  await step("the execution finished with every step recorded", async () => {
    const list = await call(`/api/executions?flowId=${ctx.flowId}`, { cookie: ctx.cookie });
    const run = list.data.executions.find((item) => item.chatId === ctx.chatId);
    assert.equal(run.state, "FINISHED");
    const detail = await call(`/api/executions/${run.id}`, { cookie: ctx.cookie });
    assert.deepEqual(detail.data.execution.executionData.map((item) => `${item.nodeId}:${item.status}`), ["start:FINISHED", "draft:FINISHED", "review:FINISHED", "sent:FINISHED"]);
    assert.equal(detail.data.execution.executionData[2].branch, "proceed");
  });
}

async function accessChecks(ctx) {
  const key = { Authorization: `Bearer ${ctx.apiKey}` };
  await step("the widget script is served", async () => {
    const script = await call("/agentstudio.js");
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type"), /javascript/);
    assert.match(script.data, /agentstudio-chatbot/);
  });
  await step("CORS preflight is answered only for the allowed page", async () => {
    const ok = await fetch(`${APP}/api/v1/prediction/${ctx.flowId}`, { method: "OPTIONS", headers: { Origin: PAGE_ORIGIN, "Access-Control-Request-Method": "POST" } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get("access-control-allow-origin"), PAGE_ORIGIN);
    const bad = await fetch(`${APP}/api/v1/prediction/${ctx.flowId}`, { method: "OPTIONS", headers: { Origin: EVIL_ORIGIN, "Access-Control-Request-Method": "POST" } });
    assert.equal(bad.status, 403);
  });
  await step("widget config needs the key and an allowed domain", async () => {
    assert.equal((await call(`/api/v1/public-chatbotConfig/${ctx.flowId}`, { headers: { Origin: PAGE_ORIGIN } })).status, 401);
    assert.equal((await call(`/api/v1/public-chatbotConfig/${ctx.flowId}`, { headers: { Origin: EVIL_ORIGIN, ...key } })).status, 403);
    const ok = await call(`/api/v1/public-chatbotConfig/${ctx.flowId}`, { headers: { Origin: PAGE_ORIGIN, ...key } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.title, "Gate bot");
    assert.deepEqual(ok.data.starterPrompts, ["Write a reply"]);
  });
  await step("prediction without the key or with a wrong key is refused with 401", async () => {
    assert.equal((await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: { Origin: PAGE_ORIGIN }, body: { question: "hi" } })).status, 401);
    assert.equal((await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: { Origin: PAGE_ORIGIN, Authorization: "Bearer ac_wrong" }, body: { question: "hi" } })).status, 401);
  });
  await step("the public chatbot page is refused for a key-protected flow", async () => {
    const page = await call(`/chatbot/${ctx.flowId}`);
    assert.match(page.data, /not available/);
  });
}

async function abortCheck(ctx) {
  // A backend call: the flow's key and no Origin header, as a server sends it. The domain list applies only to browsers.
  const api = { Authorization: `Bearer ${ctx.apiKey}` };
  await step("abort ends a run that is waiting for input", async () => {
    const chatId = `gate-abort-${randomBytes(4).toString("hex")}`;
    const paused = await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: api, body: { question: "stop me", chatId } });
    assert.ok(paused.data.action);
    const aborted = await call(`/api/v1/chatmessage/abort/${ctx.flowId}/${chatId}`, { method: "PUT", headers: api });
    assert.equal(aborted.status, 200);
    assert.equal(aborted.data.waiting, 1);
    const late = await call(`/api/v1/prediction/${ctx.flowId}`, { method: "POST", headers: api, body: { chatId, humanInput: { type: "proceed" } } });
    assert.equal(late.status, 409);
  });
}

async function mcpCheck(ctx) {
  const headers = (key) => ({ Accept: "application/json, text/event-stream", "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) });
  const rpc = (key, method, params, id = 1) => fetch(`${APP}/api/v1/mcp/${ctx.flowId}`, { method: "POST", headers: headers(key), body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
  await step("MCP endpoint refuses a wrong key", async () => {
    assert.equal((await rpc("ac_wrong", "tools/list", {})).status, 401);
  });
  await step("MCP lists the flow as a tool and runs it with the flow's key", async () => {
    const init = await rpc(ctx.apiKey, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gate", version: "1" } });
    assert.equal(init.status, 200, await init.clone().text());
    const tools = await (await rpc(ctx.apiKey, "tools/list", {}, 2)).json();
    const tool = tools.result.tools[0];
    assert.equal(tool.name, "ask_gate_approval_flow");
    const result = await (await rpc(ctx.apiKey, "tools/call", { name: tool.name, arguments: { question: "via mcp" } }, 3)).json();
    assert.equal(result.result.isError, undefined, JSON.stringify(result));
    assert.match(result.result.content[0].text, /Approve this\? Draft: VIA MCP/);
    const chatId = result.result.structuredContent.chatId;
    const resumed = await (await rpc(ctx.apiKey, "tools/call", { name: tool.name, arguments: { chatId, humanInput: { type: "reject" } } }, 4)).json();
    assert.equal(resumed.result.content[0].text, "Discarded.");
  });
}

console.log(`Phase 3 gate against ${APP} (external page ${PAGE_ORIGIN})`);
try {
  if (resumeFile) {
    await resume(JSON.parse(await readFile(resumeFile, "utf8")));
  } else {
    const ctx = await setUp();
    await accessChecks(ctx);
    const paused = await pause(ctx);
    if (pauseOnly) {
      await writeFile(pauseOnly, JSON.stringify(paused, null, 2));
      console.log(`Paused run saved to ${pauseOnly}. Restart the server if you like, then run with --resume ${pauseOnly}`);
    } else {
      await resume(paused);
      await abortCheck(ctx);
      await mcpCheck(ctx);
    }
  }
  console.log(`\n${passed} checks passed.`);
} catch (error) {
  console.error(`\n${error instanceof Error ? error.stack : error}`);
  process.exit(1);
}
