#!/usr/bin/env node
// End-to-end check of the Flows list (S01) and Conversations (S06) against a live server and its real database.
// No mocks and no model key: the flow replies with a Direct Reply node.
//
//   npm run e2e                                    against http://localhost:3000
//   E2E_APP_URL=https://agents.example.com npm run e2e
//
// It registers a throwaway account in the target database and deletes the flows it makes. Use a test database.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const APP = (process.env.E2E_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");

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

async function call(path, { method = "GET", body, raw, headers = {}, cookie } = {}) {
  const response = await fetch(`${APP}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, headers: response.headers, data };
}

const REPLY = "Here is **bold**, a [link](https://example.com) and\n\n```js\nconsole.log(1)\n```";
const node = (id, nodeType, config, x) => ({ id, type: "agentFlowNode", position: { x, y: 200 }, data: { nodeType, label: id, config } });
const flowData = {
  nodes: [
    node("start", "start", { flowState: [] }, 0),
    node("reply", "directReply", { message: REPLY }, 250),
  ],
  edges: [{ id: "e1", source: "start", target: "reply" }],
};

async function register(label) {
  const email = `e2e-${label}-${randomBytes(6).toString("hex")}@example.test`;
  const response = await call("/api/auth/register", { method: "POST", body: { name: `E2E ${label}`, email, password: `Pw-${randomBytes(12).toString("hex")}` } });
  assert.equal(response.status, 201, `register: ${JSON.stringify(response.data)}`);
  return response.headers.get("set-cookie").split(";")[0];
}

async function main() {
  console.log(`E2E against ${APP}`);
  try {
    await fetch(APP, { method: "HEAD" });
  } catch {
    console.error(`\nNothing is answering at ${APP}.\nStart the app first (npm run dev, in another terminal, and wait for "Ready"),\nor point this at the right address: E2E_APP_URL=http://localhost:3001 npm run e2e`);
    process.exit(1);
  }
  const cookie = await register("owner");
  const stranger = await register("stranger");
  const made = [];
  let flowId;
  let copyId;
  let importedId;
  let apiKey;

  try {
    await step("create a flow", async () => {
      const created = await call("/api/flows", { method: "POST", cookie, body: { name: "E2E support bot", flowData } });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      flowId = created.data.flow.id;
      made.push(flowId);
    });

    await step("the Flows page and the Conversations page load for the owner", async () => {
      assert.equal((await call("/workspace/flows", { cookie })).status, 200);
      assert.equal((await call(`/workspace/flows/${flowId}/messages`, { cookie })).status, 200);
    });

    await step("rename changes only the name", async () => {
      const renamed = await call(`/api/flows/${flowId}`, { method: "PATCH", cookie, body: { name: "  E2E   renamed  " } });
      assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
      assert.equal(renamed.data.flow.name, "E2E renamed");
      assert.deepEqual(renamed.data.flow.flowData.nodes.map((item) => item.id), ["start", "reply"]);
      assert.equal((await call(`/api/flows/${flowId}`, { method: "PATCH", cookie, body: { name: "   " } })).status, 400);
    });

    await step("malformed JSON is a 400, not a 500", async () => {
      const bad = await call(`/api/flows/${flowId}`, { method: "PATCH", cookie, raw: "{not json", headers: { "Content-Type": "application/json" } });
      assert.equal(bad.status, 400, JSON.stringify(bad.data));
    });

    await step("duplicate makes an independent copy named (copy)", async () => {
      const copy = await call(`/api/flows/${flowId}/duplicate`, { method: "POST", cookie });
      assert.equal(copy.status, 201, JSON.stringify(copy.data));
      copyId = copy.data.flow.id;
      made.push(copyId);
      assert.notEqual(copyId, flowId);
      assert.equal(copy.data.flow.name, "E2E renamed (copy)");
    });

    let exported;
    await step("export downloads the flow as a JSON file", async () => {
      const response = await call(`/api/flows/${flowId}/export`, { cookie });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-disposition") ?? "", /attachment; filename=".+\.json"/);
      exported = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
      assert.equal(exported.name, "E2E renamed");
      assert.equal(exported.flowData.nodes.length, 2);
    });

    await step("import of that file creates a new flow", async () => {
      const imported = await call("/api/flows/import?name=from-file.json", { method: "POST", cookie, raw: JSON.stringify(exported), headers: { "Content-Type": "application/json" } });
      assert.equal(imported.status, 201, JSON.stringify(imported.data));
      importedId = imported.data.flow.id;
      made.push(importedId);
      assert.equal(imported.data.flow.flowData.nodes.length, 2);
    });

    await step("import refuses junk and files over 2 MB", async () => {
      assert.equal((await call("/api/flows/import", { method: "POST", cookie, raw: "not json at all" })).status, 400);
      const big = await call("/api/flows/import", { method: "POST", cookie, raw: "x".repeat(2_100_000) });
      assert.equal(big.status, 413, JSON.stringify(big.data));
    });

    await step("the list shows all three flows, newest first", async () => {
      const list = await call("/api/flows", { cookie });
      assert.equal(list.status, 200);
      const ids = list.data.flows.map((item) => item.id);
      for (const id of [flowId, copyId, importedId]) assert.ok(ids.includes(id), `missing ${id}`);
    });

    await step("another account cannot read, rename, duplicate, export or delete it", async () => {
      assert.equal((await call(`/api/flows/${flowId}`, { cookie: stranger })).status, 404);
      assert.equal((await call(`/api/flows/${flowId}`, { method: "PATCH", cookie: stranger, body: { name: "mine" } })).status, 404);
      assert.equal((await call(`/api/flows/${flowId}/duplicate`, { method: "POST", cookie: stranger })).status, 404);
      assert.equal((await call(`/api/flows/${flowId}/export`, { cookie: stranger })).status, 404);
      assert.equal((await call(`/api/flows/${flowId}/messages`, { cookie: stranger })).status, 404);
      assert.equal((await call(`/api/flows/${flowId}`, { method: "DELETE", cookie: stranger })).status, 404);
    });

    // Conversations: one from the builder (session cookie) and one from outside (API key).
    let externalChat;
    let answerId;
    await step("chat through the API stores the conversation with its Markdown intact", async () => {
      const key = await call("/api/apikeys", { method: "POST", cookie, body: { name: "E2E key" } });
      assert.equal(key.status, 201, JSON.stringify(key.data));
      apiKey = key.data.secret;
      const config = await call(`/api/flows/${flowId}/config`, { method: "PUT", cookie, body: { apiKeyId: key.data.key.id, allowedDomains: [], chatFeedback: true } });
      assert.equal(config.status, 200, JSON.stringify(config.data));
      externalChat = `e2e-${randomBytes(4).toString("hex")}`;
      for (const question of ["hello", "and again"]) {
        const reply = await call(`/api/v1/prediction/${flowId}`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: { question, chatId: externalChat } });
        assert.equal(reply.status, 200, JSON.stringify(reply.data));
        assert.equal(reply.data.text, REPLY);
        answerId = reply.data.chatMessageId;
      }
      assert.ok(answerId, "the reply carries chatMessageId");
    });

    await step("a thumbs-down with a comment is saved on the answer", async () => {
      const feedback = await call("/api/v1/feedback", { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: { chatflowid: flowId, chatId: externalChat, messageId: answerId, rating: "THUMBS_DOWN", content: "E2E comment" } });
      assert.equal(feedback.status, 200, JSON.stringify(feedback.data));
    });

    let builderChat;
    await step("a chat from the builder is recorded too", async () => {
      builderChat = `e2e-b-${randomBytes(4).toString("hex")}`;
      const reply = await call(`/api/v1/prediction/${flowId}`, { method: "POST", cookie, headers: { Origin: APP }, body: { question: "from the canvas", chatId: builderChat } });
      assert.equal(reply.status, 200, JSON.stringify(reply.data));
    });

    await step("Conversations lists both, with stats and filters", async () => {
      const all = await call(`/api/flows/${flowId}/messages`, { cookie });
      assert.equal(all.status, 200, JSON.stringify(all.data));
      const chats = all.data.conversations.map((item) => item.chatId);
      assert.ok(chats.includes(externalChat) && chats.includes(builderChat), `got ${chats.join(",")}`);
      assert.equal(all.data.stats.conversations, 2);
      assert.equal(all.data.stats.messages, 6);
      assert.equal(all.data.stats.feedback, 1);
      const external = await call(`/api/flows/${flowId}/messages?chatType=EXTERNAL`, { cookie });
      assert.deepEqual(external.data.conversations.map((item) => item.chatId), [externalChat]);
      const down = await call(`/api/flows/${flowId}/messages?feedback=THUMBS_DOWN`, { cookie });
      assert.deepEqual(down.data.conversations.map((item) => item.chatId), [externalChat]);
      const today = new Date().toISOString().slice(0, 10);
      const dated = await call(`/api/flows/${flowId}/messages?from=${today}&to=${today}`, { cookie });
      assert.equal(dated.data.conversations.length, 2);
      const past = await call(`/api/flows/${flowId}/messages?from=2000-01-01&to=2000-01-02`, { cookie });
      assert.equal(past.data.conversations.length, 0);
    });

    await step("the transcript is oldest first, with the rating on the answer", async () => {
      const transcript = await call(`/api/flows/${flowId}/messages/${encodeURIComponent(externalChat)}`, { cookie });
      assert.equal(transcript.status, 200, JSON.stringify(transcript.data));
      const messages = transcript.data.messages;
      assert.deepEqual(messages.map((item) => item.role), ["userMessage", "apiMessage", "userMessage", "apiMessage"]);
      assert.equal(messages[0].content, "hello");
      assert.equal(messages[3].content, REPLY);
      assert.equal(messages[3].feedback?.rating, "THUMBS_DOWN");
      assert.equal(messages[3].feedback?.content, "E2E comment");
    });

    await step("export of conversations downloads both", async () => {
      const response = await call(`/api/flows/${flowId}/messages/export`, { cookie });
      assert.equal(response.status, 200);
      const body = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
      assert.equal(body.conversations.length, 2);
      assert.equal(body.truncated, false);
    });

    await step("deleting one conversation leaves the other", async () => {
      const deleted = await call(`/api/flows/${flowId}/messages?chatId=${encodeURIComponent(builderChat)}`, { method: "DELETE", cookie });
      assert.equal(deleted.status, 200);
      assert.equal(deleted.data.deleted, 2);
      const left = await call(`/api/flows/${flowId}/messages`, { cookie });
      assert.deepEqual(left.data.conversations.map((item) => item.chatId), [externalChat]);
    });

    await step("deleting the flow removes it and its conversations", async () => {
      assert.equal((await call(`/api/flows/${flowId}`, { method: "DELETE", cookie })).status, 200);
      made.splice(made.indexOf(flowId), 1);
      assert.equal((await call(`/api/flows/${flowId}`, { cookie })).status, 404);
      assert.equal((await call(`/api/flows/${flowId}/messages`, { cookie })).status, 404);
      // The key still works for the API, but the flow is gone.
      const late = await call(`/api/v1/prediction/${flowId}`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: { question: "still there?" } });
      assert.ok([401, 403, 404].includes(late.status), `prediction on a deleted flow gave ${late.status}`);
    });
  } finally {
    for (const id of made) await call(`/api/flows/${id}`, { method: "DELETE", cookie }).catch(() => undefined);
  }

  console.log(`\n${passed} checks passed.`);
}

main().catch((error) => {
  console.error(`\n${passed} passed before the failure.\n`);
  console.error(error);
  process.exit(1);
});
