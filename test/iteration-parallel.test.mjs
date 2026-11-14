import test from "node:test";
import assert from "node:assert/strict";
import { runAgentflow } from "../src/lib/agentflow/engine.ts";
import { collectFlowIssues } from "../src/lib/agentflow/nodes.ts";

const node = (id, nodeType, config = {}, extra = {}) => ({ id, position: { x: 0, y: 0 }, data: { nodeType, label: id, config }, ...extra });
const base = { flowId: "f", chatId: "c", sessionId: "s", history: [] };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Start -> Iteration over `items` with HTTP -> Direct Reply "{{ http.output }}" inside. */
function iterationFlow(items, iterationConfig = {}, inner = []) {
  return {
    nodes: [
      node("start", "start", {}),
      node("iter", "iteration", { arrayInput: JSON.stringify(items), ...iterationConfig }, { width: 400, height: 200 }),
      node("http", "http", { method: "GET", url: "https://api.example.com/{{ $iteration }}", headers: "{}" }, { parentId: "iter" }),
      node("echo", "directReply", { message: "item {{ $iteration.index }}: {{ http.output }}" }, { parentId: "iter" }),
      ...inner,
    ],
    edges: [{ source: "start", target: "iter" }, { source: "http", target: inner.length ? inner[0].id : "echo" }, ...(inner.length ? [{ source: inner.at(-1).id, target: "echo" }] : [])],
  };
}

function trackingHttp(delayFor) {
  const stats = { active: 0, peak: 0, calls: [] };
  const httpRequest = async (request) => {
    const item = decodeURIComponent(new URL(request.url).pathname.slice(1));
    stats.calls.push(item);
    stats.active += 1; stats.peak = Math.max(stats.peak, stats.active);
    await sleep(delayFor(item));
    stats.active -= 1;
    if (item === "boom") throw new Error("upstream down");
    return `reply for ${item}`;
  };
  return { stats, httpRequest };
}

test("by default items run one after another", async () => {
  const { stats, httpRequest } = trackingHttp(() => 5);
  const result = await runAgentflow({ ...base, flowData: iterationFlow(["a", "b", "c"]), question: "q", httpRequest });
  assert.equal(stats.peak, 1);
  assert.deepEqual(JSON.parse(result.text), ["item 0: reply for a", "item 1: reply for b", "item 2: reply for c"]);
});

test("in parallel, items overlap, each sees its own outputs, and results keep the item order", async () => {
  const delays = { a: 40, b: 5, c: 20 };
  const { stats, httpRequest } = trackingHttp((item) => delays[item]);
  const result = await runAgentflow({ ...base, flowData: iterationFlow(["a", "b", "c"], { parallel: true }), question: "q", httpRequest });
  assert.equal(stats.peak, 3);
  assert.deepEqual(JSON.parse(result.text), ["item 0: reply for a", "item 1: reply for b", "item 2: reply for c"]);
});

test("at most 5 items run at once", async () => {
  const items = Array.from({ length: 12 }, (_, index) => `i${index}`);
  const { stats, httpRequest } = trackingHttp(() => 10);
  const result = await runAgentflow({ ...base, flowData: iterationFlow(items, { parallel: true }), question: "q", httpRequest });
  assert.equal(stats.peak, 5);
  assert.equal(JSON.parse(result.text).length, 12);
});

test("a Loop inside an Iteration counts its repeats per item", async () => {
  for (const parallel of [false, true]) {
    const { stats, httpRequest } = trackingHttp(() => 1);
    const flowData = iterationFlow(["a", "b", "c"], { parallel }, [node("again", "loop", { loopBackTo: "http", maxLoopCount: 1 }, { parentId: "iter" })]);
    await runAgentflow({ ...base, flowData, question: "q", httpRequest });
    assert.equal(stats.calls.length, 6, `parallel=${parallel}: every item repeats once`);
  }
});

test("when one item fails, the run fails and no new items start", async () => {
  const items = ["boom", ...Array.from({ length: 9 }, (_, index) => `i${index}`)];
  const { stats, httpRequest } = trackingHttp((item) => (item === "boom" ? 1 : 30));
  await assert.rejects(runAgentflow({ ...base, flowData: iterationFlow(items, { parallel: true }), question: "q", httpRequest }));
  await sleep(80);
  assert.ok(stats.calls.length <= 5, `started ${stats.calls.length} items`);
});

test("a parallel Iteration passes validation", () => {
  const flow = iterationFlow(["a"], { parallel: true });
  assert.deepEqual(collectFlowIssues(flow).filter((issue) => issue.severity === "error"), []);
});
