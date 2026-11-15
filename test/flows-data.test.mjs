import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo({ workspaces: ["ws-a", "ws-b"] });
const { createFlow, deleteFlow, duplicateFlow, getFlow, listFlows, renameFlow } = await import("../src/lib/server/flows.ts");

const flowData = () => ({
  nodes: [
    { id: "start_0", position: { x: 0, y: 0 }, data: { nodeType: "start" } },
    { id: "agent_0", position: { x: 200, y: 0 }, data: { nodeType: "agent", config: { credentialId: "cred-1", model: "gpt-4o-mini" } } },
  ],
  edges: [{ id: "e1", source: "start_0", target: "agent_0" }],
});

test("rename changes only the name and keeps the graph", async () => {
  const flow = await createFlow("ws-a", { name: "Original", flowData: flowData() });
  const renamed = await renameFlow("ws-a", flow.id, { name: "  New   name  " });
  assert.equal(renamed.name, "New name");
  assert.deepEqual(renamed.flowData, flow.flowData);
  assert.equal(renamed.id, flow.id);
});

test("rename refuses an empty or over-long name", async () => {
  const flow = await createFlow("ws-a", { name: "Keep", flowData: flowData() });
  await assert.rejects(renameFlow("ws-a", flow.id, { name: "   " }), { name: "ZodError" });
  await assert.rejects(renameFlow("ws-a", flow.id, { name: "x".repeat(81) }), { name: "ZodError" });
  assert.equal((await getFlow("ws-a", flow.id)).name, "Keep");
});

test("duplicate copies the graph, kind and description under a new ID and name", async () => {
  const flow = await createFlow("ws-a", { name: "Support agent", kind: "assistant", description: "Answers tickets", flowData: flowData() });
  const copy = await duplicateFlow("ws-a", flow.id);
  assert.notEqual(copy.id, flow.id);
  assert.equal(copy.name, "Support agent (copy)");
  assert.equal(copy.kind, "assistant");
  assert.equal(copy.description, "Answers tickets");
  assert.deepEqual(copy.flowData, flow.flowData);
  // Within the same workspace the credential stays, so the copy runs as the original does.
  assert.equal(copy.flowData.nodes[1].data.config.credentialId, "cred-1");
  const second = await duplicateFlow("ws-a", flow.id);
  assert.equal(second.name, "Support agent (copy 2)");
});

test("a duplicate does not carry deployment settings and is independent of the original", async () => {
  const flow = await createFlow("ws-a", { name: "Deployed", flowData: flowData() });
  const stored = collections.get("flows").docs.find((doc) => doc.id === flow.id);
  stored.config = { apiKeyId: "key-1", isPublic: true, allowedDomains: ["https://example.com"] };
  const copy = await duplicateFlow("ws-a", flow.id);
  assert.equal(copy.config, undefined);
  await renameFlow("ws-a", copy.id, { name: "Changed copy" });
  collections.get("flows").docs.find((doc) => doc.id === copy.id).flowData.nodes.push({ id: "x", position: { x: 0, y: 0 }, data: {} });
  assert.equal((await getFlow("ws-a", flow.id)).flowData.nodes.length, 2);
});

test("another workspace cannot rename, duplicate or read a flow", async () => {
  const flow = await createFlow("ws-a", { name: "Private", flowData: flowData() });
  await assert.rejects(renameFlow("ws-b", flow.id, { name: "Taken" }), { status: 404 });
  await assert.rejects(duplicateFlow("ws-b", flow.id), { status: 404 });
  assert.equal(await getFlow("ws-b", flow.id), null);
  assert.equal((await listFlows("ws-b")).some((item) => item.id === flow.id), false);
  assert.equal((await getFlow("ws-a", flow.id)).name, "Private");
});

test("unknown flows give 404", async () => {
  await assert.rejects(renameFlow("ws-a", "missing", { name: "x" }), { status: 404 });
  await assert.rejects(duplicateFlow("ws-a", "missing"), { status: 404 });
});

test("deleting a flow also deletes its conversations and ratings, and nothing else", async () => {
  const flow = await createFlow("ws-a", { name: "Goes away", flowData: flowData() });
  const keep = await createFlow("ws-a", { name: "Stays", flowData: flowData() });
  const db = (await globalThis.__agentCreatorMongoClient).db();
  const messages = db.collection("chat_messages");
  const feedback = db.collection("chat_feedback");
  messages.docs.push({ workspaceId: "ws-a", chatflowid: flow.id, chatId: "c1" }, { workspaceId: "ws-a", chatflowid: keep.id, chatId: "c2" }, { workspaceId: "ws-b", chatflowid: flow.id, chatId: "c3" });
  feedback.docs.push({ workspaceId: "ws-a", chatflowid: flow.id, chatId: "c1" }, { workspaceId: "ws-a", chatflowid: keep.id, chatId: "c2" });
  await deleteFlow("ws-a", flow.id);
  assert.equal(await getFlow("ws-a", flow.id), null);
  assert.deepEqual(messages.docs.map((doc) => doc.chatId).sort(), ["c2", "c3"]);
  assert.deepEqual(feedback.docs.map((doc) => doc.chatId), ["c2"]);
});
