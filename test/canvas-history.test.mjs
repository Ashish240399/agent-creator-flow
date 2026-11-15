import test from "node:test";
import assert from "node:assert/strict";
import { copySelection, pasteClipboard, snapshotKey, snapshotOf } from "../src/lib/canvas-history.ts";

const node = (id, nodeType, extra = {}) => ({ id, type: "agentFlowNode", position: { x: 100, y: 100 }, data: { label: id, nodeType, config: { model: "m" } }, ...extra });
let counter = 0;
const newId = (item) => `${item.data.nodeType}-new${++counter}`;

test("snapshots ignore run status, selection and measured sizes", () => {
  const a = snapshotOf([node("a", "agent", { selected: true, measured: { width: 1 }, data: { label: "a", nodeType: "agent", status: "FINISHED", config: {} } })], [{ id: "e", source: "a", target: "b", selected: true }]);
  const b = snapshotOf([node("a", "agent", { data: { label: "a", nodeType: "agent", config: {} } })], [{ id: "e", source: "a", target: "b" }]);
  assert.equal(snapshotKey(a), snapshotKey(b));
  const moved = snapshotOf([node("a", "agent", { position: { x: 1, y: 1 }, data: { label: "a", nodeType: "agent", config: {} } })], [{ id: "e", source: "a", target: "b" }]);
  assert.notEqual(snapshotKey(a), snapshotKey(moved));
});

test("copy takes selected nodes and the edges between them, never the Start node", () => {
  const nodes = [node("start", "start", { selected: true }), node("a", "agent", { selected: true }), node("b", "llm", { selected: true }), node("c", "llm")];
  const edges = [{ id: "e1", source: "start", target: "a" }, { id: "e2", source: "a", target: "b" }, { id: "e3", source: "b", target: "c" }];
  const copied = copySelection(nodes, edges);
  assert.deepEqual(copied.nodes.map((item) => item.id), ["a", "b"]);
  assert.deepEqual(copied.edges.map((item) => item.id), ["e2"]);
  assert.equal(copySelection([node("a", "agent")], []), null, "nothing selected");
});

test("paste gives new IDs, keeps links between copies, offsets and selects them", () => {
  const copied = copySelection([node("a", "agent", { selected: true }), node("b", "llm", { selected: true })], [{ id: "e2", source: "a", target: "b", sourceHandle: "out" }]);
  const pasted = pasteClipboard(copied, newId);
  assert.deepEqual(pasted.nodes.map((item) => item.id), ["agent-new1", "llm-new2"]);
  assert.deepEqual(pasted.nodes.map((item) => [item.position.x, item.selected]), [[140, true], [140, true]]);
  assert.equal(pasted.edges[0].source, "agent-new1");
  assert.equal(pasted.edges[0].target, "llm-new2");
  assert.equal(pasted.edges[0].sourceHandle, "out");
  assert.notEqual(pasted.edges[0].id, "e2");
  pasted.nodes[0].data.config.model = "changed";
  assert.equal(copied.nodes[0].data.config.model, "m", "pasted nodes don't share config with the clipboard");
});

test("Iteration children: copied with their Iteration they stay inside it; alone they keep their place", () => {
  const iteration = node("it", "iteration", { selected: true, position: { x: 500, y: 300 } });
  const child = node("child", "llm", { selected: true, parentId: "it", extent: "parent", position: { x: 20, y: 30 } });
  const both = pasteClipboard(copySelection([child, iteration], []), newId);
  assert.equal(both.nodes[0].data.nodeType, "iteration", "parents come first");
  assert.equal(both.nodes[1].parentId, both.nodes[0].id);
  assert.deepEqual(both.nodes[1].position, { x: 20, y: 30 });

  const alone = copySelection([{ ...iteration, selected: false }, child], []);
  assert.equal(alone.nodes[0].parentId, undefined);
  assert.equal(alone.nodes[0].extent, undefined);
  assert.deepEqual(alone.nodes[0].position, { x: 520, y: 330 });
});
