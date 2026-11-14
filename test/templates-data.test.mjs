import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const { createFlow, deleteFlow } = await import("../src/lib/server/flows.ts");
const { createTemplate, deleteTemplate, listTemplates } = await import("../src/lib/server/templates.ts");

const flowData = () => ({
  nodes: [
    { id: "start_0", position: { x: 0, y: 0 }, data: { nodeType: "start", status: "FINISHED" } },
    { id: "agent_0", position: { x: 200, y: 0 }, data: { nodeType: "agent", config: { credentialId: "cred-1", model: "gpt-4o-mini" } } },
  ],
  edges: [{ id: "e1", source: "start_0", target: "agent_0" }],
});

test("save a flow as a template, then list it", async () => {
  const flow = await createFlow("ws-a", { name: "Source", flowData: flowData() });
  const template = await createTemplate("ws-a", { flowId: flow.id, name: "  My  template ", description: "d", usecases: "a, b" });
  assert.equal(template.name, "My template");
  assert.deepEqual(template.usecases, ["a", "b"]);
  assert.equal(template.builtIn, false);
  assert.doesNotMatch(JSON.stringify(template), /credentialId|FINISHED/);
  const listed = await listTemplates("ws-a");
  assert.equal(listed.builtIn.length, 4);
  assert.equal(listed.custom[0].id, template.id);
  assert.equal(typeof listed.custom[0].createdAt, "string");
  assert.equal(listed.custom[0].workspaceId, undefined);
  assert.equal(listed.custom[0]._id, undefined);
  assert.doesNotMatch(JSON.stringify(collections.get("custom_templates").docs), /credentialId/);
});

test("custom templates are listed newest first", async () => {
  const flow = await createFlow("ws-order", { name: "Source", flowData: flowData() });
  const first = await createTemplate("ws-order", { flowId: flow.id, name: "First" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await createTemplate("ws-order", { flowId: flow.id, name: "Second" });
  assert.deepEqual((await listTemplates("ws-order")).custom.map((t) => t.id), [second.id, first.id]);
});

test("another workspace cannot see, save from or delete it", async () => {
  const flow = await createFlow("ws-a", { name: "Private", flowData: flowData() });
  const template = await createTemplate("ws-a", { flowId: flow.id, name: "Mine" });
  assert.deepEqual((await listTemplates("ws-b")).custom, []);
  await assert.rejects(createTemplate("ws-b", { flowId: flow.id, name: "x" }), { status: 404 });
  await assert.rejects(deleteTemplate("ws-b", template.id), { status: 404 });
  assert.ok((await listTemplates("ws-a")).custom.some((t) => t.id === template.id));
});

test("saving a deleted flow is a 404", async () => {
  const flow = await createFlow("ws-a", { name: "Gone", flowData: flowData() });
  await deleteFlow("ws-a", flow.id);
  await assert.rejects(createTemplate("ws-a", { flowId: flow.id, name: "x" }), { status: 404, message: "Flow not found" });
});

test("delete removes one template; built-ins cannot be deleted", async () => {
  const flow = await createFlow("ws-del", { name: "Source", flowData: flowData() });
  const template = await createTemplate("ws-del", { flowId: flow.id, name: "Bye" });
  await deleteTemplate("ws-del", template.id);
  assert.deepEqual((await listTemplates("ws-del")).custom, []);
  await assert.rejects(deleteTemplate("ws-del", template.id), { status: 404, message: "Template not found" });
  await assert.rejects(deleteTemplate("ws-a", "builtin-support-router"), { status: 404 });
});

test("bad input is refused", async () => {
  const flow = await createFlow("ws-a", { name: "Source", flowData: flowData() });
  await assert.rejects(createTemplate("ws-a", { flowId: flow.id, name: "   " }), { name: "ZodError" });
  await assert.rejects(createTemplate("ws-a", { flowId: flow.id, name: "x".repeat(81) }), { name: "ZodError" });
  await assert.rejects(createTemplate("ws-a", { name: "no flow" }), { name: "ZodError" });
});
