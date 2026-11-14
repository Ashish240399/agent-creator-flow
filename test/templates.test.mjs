import test from "node:test";
import assert from "node:assert/strict";

const { BUILT_IN_TEMPLATES } = await import("../src/lib/agentflow/templates/index.ts");
const { normalizeUsecases, templateFlowData } = await import("../src/lib/agentflow/templates.ts");
const { FlowDefinitionSchema } = await import("../src/lib/agentflow/types.ts");
const { collectFlowIssues } = await import("../src/lib/agentflow/nodes.ts");

test("every built-in is a valid flow with one Start and unique IDs", () => {
  for (const template of BUILT_IN_TEMPLATES) {
    assert.ok(FlowDefinitionSchema.safeParse(template.flowData).success, template.id);
    assert.equal(template.flowData.nodes.filter((n) => n.data.nodeType === "start").length, 1, template.id);
    assert.equal(new Set(template.flowData.nodes.map((n) => n.id)).size, template.flowData.nodes.length, template.id);
    assert.match(template.id, /^builtin-/);
    assert.ok(template.usecases.length >= 1 && template.builtIn, template.id);
  }
  assert.equal(BUILT_IN_TEMPLATES.length, 9);
  assert.equal(new Set(BUILT_IN_TEMPLATES.map((t) => t.id)).size, 9);
});

// Templates that need something only your workspace has ask for exactly that, and nothing else.
const NEEDS_YOUR_PART = {
  "builtin-rag-rewrite-loop": ["Retriever: select a document store."],
  "builtin-sql-agent": ["Run the query: enter an HTTPS URL."],
  "builtin-agent-as-tool": ["Ask the specialist: select a flow to execute."],
};

test("built-ins pass the validator; some only ask for your own store, endpoint or flow", () => {
  for (const template of BUILT_IN_TEMPLATES) {
    const issues = collectFlowIssues(template.flowData);
    const errors = issues.filter((i) => i.severity === "error").map((i) => i.message);
    assert.deepEqual(errors, NEEDS_YOUR_PART[template.id] ?? [], template.id);
    assert.deepEqual(issues.filter((i) => i.severity === "warning"), [], template.id);
  }
});

test("built-ins hold no credential references", () => {
  assert.doesNotMatch(JSON.stringify(BUILT_IN_TEMPLATES), /credentialId/);
});

test("normalizeUsecases trims, drops empties and duplicates, caps count and length", () => {
  assert.deepEqual(normalizeUsecases(" support,, triage , Support,"), ["support", "triage"]);
  assert.deepEqual(normalizeUsecases("a,b,c,d,e,f,g"), ["a", "b", "c", "d", "e", "f"]);
  assert.equal(normalizeUsecases("x".repeat(40))[0].length, 30);
  assert.deepEqual(normalizeUsecases(["  rag ", "RAG", ""]), ["rag"]);
  assert.deepEqual(normalizeUsecases(undefined), []);
});

test("templateFlowData strips credentials and run status, and copies", () => {
  const flow = { nodes: [{ id: "a", position: { x: 0, y: 0 }, data: { nodeType: "agent", status: "FINISHED", config: { credentialId: "c", model: "m" } } }], edges: [] };
  const copy = templateFlowData(flow);
  assert.equal(copy.nodes[0].data.status, undefined);
  assert.equal(copy.nodes[0].data.config.credentialId, undefined);
  assert.equal(copy.nodes[0].data.config.model, "m");
  assert.equal(flow.nodes[0].data.config.credentialId, "c");
  assert.equal(flow.nodes[0].data.status, "FINISHED");
});

test("a node reached only through a Loop's jump is not reported as unreachable", () => {
  const n = (id, nodeType, config = {}) => ({ id, position: { x: 0, y: 0 }, data: { nodeType, label: id, config } });
  const flow = {
    nodes: [n("start", "start"), n("loop", "loop", { loopBackTo: "retry", maxLoopCount: 2 }), n("retry", "directReply", { message: "again" }), n("orphan", "directReply", { message: "x" })],
    edges: [{ source: "start", target: "loop" }],
  };
  const warnings = collectFlowIssues(flow).filter((issue) => issue.severity === "warning").map((issue) => issue.nodeId);
  assert.deepEqual(warnings, ["orphan"]);
});
