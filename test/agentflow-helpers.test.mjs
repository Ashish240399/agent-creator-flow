import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

async function loadPureModule(filename) {
  const source = await readFile(new URL(filename, import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript,${encodeURIComponent(output)}`);
}

const { splitDocumentText, scoreDocumentChunk } = await loadPureModule("../src/lib/agentflow/document-text.ts");
const { calculateExpression } = await loadPureModule("../src/lib/agentflow/calculator.ts");
const { mcpActionName } = await loadPureModule("../src/lib/agentflow/tool-names.ts");
const { collectFlowIssues } = await loadPureModule("../src/lib/agentflow/nodes.ts");

test("splitDocumentText preserves short text and bounds chunks", () => {
  assert.deepEqual(splitDocumentText(" A short note. "), ["A short note."]);
  const chunks = splitDocumentText("alpha beta gamma. ".repeat(80), 200, 30);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 200 && chunk.length > 0));
  assert.throws(() => splitDocumentText("text", 100, 100), /overlap/);
});

test("retrieval score favors matching text", () => {
  assert.ok(scoreDocumentChunk("refund policy", "The refund policy allows returns.") > 0);
  assert.equal(scoreDocumentChunk("refund policy", "Shipping times for orders."), 0);
});

test("calculator parses arithmetic without JavaScript evaluation", () => {
  assert.equal(calculateExpression("2 + 3 * (4 - 1)"), "11");
  assert.equal(calculateExpression("-6 / 2"), "-3");
  assert.throws(() => calculateExpression("process.exit(0)"), /unsupported/);
  assert.throws(() => calculateExpression("4 / 0"), /Division by zero/);
});

test("MCP action names are stable, unique, and model compatible", () => {
  const first = mcpActionName("orders", "look-up/order");
  assert.match(first, /^[A-Za-z0-9_]{1,64}$/);
  assert.equal(first, mcpActionName("orders", "look-up/order"));
  assert.notEqual(first, mcpActionName("orders", "look_up_order"));
});

test("flow validation rejects unconfigured knowledge, tool, and loop nodes", () => {
  const nodes = [
    { id: "start", type: "agentFlowNode", position: { x: 0, y: 0 }, data: { nodeType: "start", config: {} } },
    { id: "retriever", type: "agentFlowNode", position: { x: 1, y: 0 }, data: { nodeType: "retriever", config: {} } },
    { id: "tool", type: "agentFlowNode", position: { x: 2, y: 0 }, data: { nodeType: "tool", config: {} } },
    { id: "loop", type: "agentFlowNode", position: { x: 3, y: 0 }, data: { nodeType: "loop", config: { loopBackTo: "missing", maxLoopCount: 0 } } },
  ];
  const edges = [
    { source: "start", target: "retriever" },
    { source: "retriever", target: "tool" },
    { source: "tool", target: "loop" },
  ];
  const messages = collectFlowIssues({ nodes, edges }).filter((issue) => issue.severity === "error").map((issue) => issue.message);
  assert.ok(messages.some((message) => message.includes("select a document store")));
  assert.ok(messages.some((message) => message.includes("select a tool")));
  assert.ok(messages.some((message) => message.includes("choose an earlier node")));
  assert.ok(messages.some((message) => message.includes("loop count")));
});
