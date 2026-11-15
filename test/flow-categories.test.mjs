import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

installFakeMongo({ workspaces: ["ws-a", "ws-b"] });
const { categoryCounts, hasCategory, normalizeCategories, parseCategoryInput } = await import("../src/lib/agentflow/flow-categories.ts");
const { buildFlowExport, parseFlowImport } = await import("../src/lib/agentflow/flow-transfer.ts");
const { createFlow, duplicateFlow, getFlow, patchFlow, updateFlow } = await import("../src/lib/server/flows.ts");

const flowData = () => ({ nodes: [{ id: "start_0", position: { x: 0, y: 0 }, data: { nodeType: "start" } }], edges: [] });

test("categories are cleaned: spaces, leading #, repeats in any case, length and count", () => {
  assert.deepEqual(normalizeCategories(["  Support  team ", "#sales", "support TEAM", "", "   "]), ["Support team", "sales"]);
  assert.equal(normalizeCategories(["x".repeat(50)])[0].length, 30);
  assert.equal(normalizeCategories(Array.from({ length: 15 }, (_, i) => `c${i}`)).length, 10);
  assert.deepEqual(parseCategoryInput("Support, Sales\nInternal,,"), ["Support", "Sales", "Internal"]);
});

test("category counts group case-insensitively and sort by name", () => {
  const counts = categoryCounts([{ categories: ["Sales", "beta"] }, { categories: ["sales"] }, {}]);
  assert.deepEqual(counts, [{ name: "beta", count: 1 }, { name: "Sales", count: 2 }]);
  assert.equal(hasCategory({ categories: ["Sales"] }, "SALES"), true);
  assert.equal(hasCategory({}, "Sales"), false);
});

test("categories are saved, changed on their own, and kept by canvas saves and copies", async () => {
  const flow = await createFlow("ws-a", { name: "Tagged", flowData: flowData(), categories: ["Support", "support", " Beta "] });
  assert.deepEqual(flow.categories, ["Support", "Beta"]);

  const patched = await patchFlow("ws-a", flow.id, { categories: ["Sales"] });
  assert.deepEqual(patched.categories, ["Sales"]);
  assert.equal(patched.name, "Tagged");

  // The canvas sends no categories: they stay.
  await updateFlow("ws-a", flow.id, { name: "Tagged", flowData: flowData() });
  assert.deepEqual((await getFlow("ws-a", flow.id)).categories, ["Sales"]);

  const copy = await duplicateFlow("ws-a", flow.id);
  assert.deepEqual(copy.categories, ["Sales"]);

  const cleared = await patchFlow("ws-a", flow.id, { categories: [] });
  assert.deepEqual(cleared.categories, []);
});

test("patching needs a name or categories, and stays inside the workspace", async () => {
  const flow = await createFlow("ws-a", { name: "Mine", flowData: flowData() });
  await assert.rejects(patchFlow("ws-a", flow.id, {}), { name: "ZodError" });
  await assert.rejects(patchFlow("ws-b", flow.id, { categories: ["x"] }), { status: 404 });
});

test("categories travel in exported files and are cleaned on import", () => {
  const file = buildFlowExport({ name: "Exported", kind: "agentflow", categories: ["Support"], flowData: flowData() });
  assert.deepEqual(file.categories, ["Support"]);
  const imported = parseFlowImport(JSON.stringify({ ...file, categories: ["  Support ", "support", "#ops"] }));
  assert.deepEqual(imported.categories, ["Support", "ops"]);
  // A malformed categories field does not stop the import.
  const lenient = parseFlowImport(JSON.stringify({ ...file, categories: "not a list" }));
  assert.equal(lenient.categories, undefined);
});
