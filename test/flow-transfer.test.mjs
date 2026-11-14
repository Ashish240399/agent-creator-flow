import test from "node:test";
import assert from "node:assert/strict";
import {
  FLOW_EXPORT_FORMAT,
  FlowImportError,
  MAX_FLOW_NAME_LENGTH,
  buildFlowExport,
  copyName,
  flowExportFileName,
  parseFlowImport,
  stripCredentialReferences,
} from "../src/lib/agentflow/flow-transfer.ts";

const graph = () => ({
  nodes: [
    { id: "start_0", position: { x: 0, y: 0 }, data: { nodeType: "start", label: "Start" } },
    {
      id: "agent_0",
      position: { x: 200, y: 0 },
      data: {
        nodeType: "agent",
        config: {
          credentialId: "cred-secret-1",
          model: "gpt-4o-mini",
          storeIds: ["store-1"],
          tools: [{ toolId: "tool-1", credentialId: "cred-secret-2", requireApproval: true }],
        },
      },
    },
  ],
  edges: [{ id: "e1", source: "start_0", target: "agent_0" }],
  viewport: { x: 0, y: 0, zoom: 1 },
});

test("credential references are removed at every depth, other references are kept", () => {
  const stripped = stripCredentialReferences(graph());
  const text = JSON.stringify(stripped);
  assert.equal(text.includes("credentialId"), false);
  assert.equal(text.includes("cred-secret"), false);
  const config = stripped.nodes[1].data.config;
  assert.deepEqual(config.storeIds, ["store-1"]);
  assert.equal(config.tools[0].toolId, "tool-1");
  assert.equal(config.tools[0].requireApproval, true);
  assert.equal(config.model, "gpt-4o-mini");
});

test("stripping does not change the stored flow", () => {
  const original = graph();
  stripCredentialReferences(original);
  assert.equal(original.nodes[1].data.config.credentialId, "cred-secret-1");
});

test("an export carries the graph, name and kind but no secrets or deployment settings", () => {
  const exported = buildFlowExport(
    { name: "Support agent", kind: "assistant", description: "Answers tickets", flowData: graph(), config: { apiKeyId: "key-1", isPublic: true } },
    new Date("2026-11-14T00:00:00Z"),
  );
  assert.equal(exported.format, FLOW_EXPORT_FORMAT);
  assert.equal(exported.version, 1);
  assert.equal(exported.exportedAt, "2026-11-14T00:00:00.000Z");
  assert.equal(exported.kind, "assistant");
  assert.equal(exported.description, "Answers tickets");
  const text = JSON.stringify(exported);
  assert.equal(text.includes("cred-secret"), false);
  assert.equal(text.includes("key-1"), false);
  assert.equal("config" in exported, false);
});

test("export then import gives back the same graph, minus credentials", () => {
  const exported = buildFlowExport({ name: "Round trip", flowData: graph() });
  const imported = parseFlowImport(JSON.stringify(exported));
  assert.equal(imported.name, "Round trip");
  assert.equal(imported.kind, "agentflow");
  assert.deepEqual(imported.flowData, stripCredentialReferences(graph()));
});

test("a bare { nodes, edges } graph imports under the fallback name", () => {
  const imported = parseFlowImport(JSON.stringify(graph()), "my-file");
  assert.equal(imported.name, "my-file");
  assert.equal(JSON.stringify(imported).includes("cred-secret"), false);
});

test("credentials smuggled into an import file are dropped", () => {
  const file = { format: FLOW_EXPORT_FORMAT, version: 1, name: "Sneaky", flowData: graph() };
  const imported = parseFlowImport(JSON.stringify(file));
  assert.equal(JSON.stringify(imported).includes("credentialId"), false);
});

test("bad import files are refused with a reason", () => {
  const cases = [
    ["not json", /not valid JSON/],
    ["[]", /does not contain a flow/],
    ['"text"', /does not contain a flow/],
    [JSON.stringify({ format: "something-else", version: 1, flowData: graph() }), /not an Agent Creator flow file/],
    [JSON.stringify({ format: FLOW_EXPORT_FORMAT, version: 99, flowData: graph() }), /newer version/],
    [JSON.stringify({ nodes: [{ id: "a" }], edges: [] }), /not valid \(at nodes\.0\.position\)/],
    [JSON.stringify({ nodes: [], edges: [] }), /has no nodes/],
  ];
  for (const [text, message] of cases) {
    assert.throws(() => parseFlowImport(text), (error) => error instanceof FlowImportError && error.status === 400 && message.test(error.message), text);
  }
});

test("oversized import files are refused with 413 before parsing", () => {
  const huge = JSON.stringify({ nodes: [], edges: [], padding: "x".repeat(2_000_001) });
  assert.throws(() => parseFlowImport(huge), (error) => error instanceof FlowImportError && error.status === 413);
});

test("graphs over the node limit are refused", () => {
  const nodes = Array.from({ length: 251 }, (_, index) => ({ id: `n${index}`, position: { x: 0, y: 0 }, data: {} }));
  assert.throws(() => parseFlowImport(JSON.stringify({ nodes, edges: [] })), FlowImportError);
});

test("imported names are trimmed and capped", () => {
  const imported = parseFlowImport(JSON.stringify({ format: FLOW_EXPORT_FORMAT, version: 1, name: `  ${"a".repeat(200)}  `, flowData: graph() }));
  assert.equal(imported.name.length, MAX_FLOW_NAME_LENGTH);
  const blank = parseFlowImport(JSON.stringify({ format: FLOW_EXPORT_FORMAT, version: 1, name: "   ", flowData: graph() }), "fallback");
  assert.equal(blank.name, "fallback");
});

test("copy names count up and skip names already taken", () => {
  assert.equal(copyName("Support agent"), "Support agent (copy)");
  assert.equal(copyName("Support agent", ["Support agent (copy)"]), "Support agent (copy 2)");
  assert.equal(copyName("Support agent (copy)", ["support agent (COPY)"]), "Support agent (copy 2)");
  assert.equal(copyName("Support agent (copy 2)", ["Support agent (copy)", "Support agent (copy 2)"]), "Support agent (copy 3)");
  assert.equal(copyName("   "), "Untitled flow (copy)");
});

test("copy names stay within the name limit", () => {
  const long = "b".repeat(MAX_FLOW_NAME_LENGTH);
  const copy = copyName(long);
  assert.equal(copy.length <= MAX_FLOW_NAME_LENGTH, true);
  assert.equal(copy.endsWith(" (copy)"), true);
});

test("download file names are safe", () => {
  assert.equal(flowExportFileName("Support agent"), "Support-agent.json");
  assert.equal(flowExportFileName('../../etc/"passwd"'), "etcpasswd.json");
  assert.equal(flowExportFileName("Café über"), "Cafe-uber.json");
  assert.equal(flowExportFileName("✨✨"), "flow.json");
});
