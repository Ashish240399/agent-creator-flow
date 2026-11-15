import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

process.env.CREDENTIALS_ENCRYPTION_KEY = "y".repeat(40);
process.env.DEFAULT_PLAN = "business";
const collections = installFakeMongo({ workspaces: ["ws-ev", "ws-other"] });
const pure = await import("../src/lib/agentflow/evaluations.ts");
const evaluations = await import("../src/lib/server/evaluations.ts");
const { runJobs } = await import("../src/lib/server/job-handlers.ts");
const { createFlow } = await import("../src/lib/server/flows.ts");
const { createCredential } = await import("../src/lib/server/workspace-resources.ts");

const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { label: id, nodeType, config } });
const echoFlow = { nodes: [node("start-1", "start"), node("reply-1", "directReply", { message: "You said: {{ question }}" })], edges: [{ id: "e1", source: "start-1", target: "reply-1" }] };

test("deterministic evaluators", () => {
  const score = (evaluator, output, expected = "") => pure.scoreDeterministic(evaluator, output, expected);
  assert.equal(score({ type: "exactMatch", ignoreCase: true }, "  Paris \n", "paris").passed, true);
  assert.equal(score({ type: "exactMatch", ignoreCase: false }, "Paris", "paris").passed, false);
  assert.match(score({ type: "exactMatch", ignoreCase: true }, "x", "").reason, /no expected output/);
  assert.equal(score({ type: "contains", ignoreCase: true }, "The capital is PARIS.", "paris").passed, true);
  assert.equal(score({ type: "regex", pattern: "^\\d{3}$", ignoreCase: false }, "123").passed, true);
  assert.equal(score({ type: "regex", pattern: "^\\d{3}$", ignoreCase: false }, "1234").passed, false);
  assert.equal(score({ type: "json" }, '```json\n{"a": 1}\n```').passed, true);
  assert.equal(score({ type: "json" }, "{a: 1}").passed, false);
});

test("evaluator settings are checked: valid patterns, each evaluator once, a judge needs criteria", () => {
  const base = { flowId: "f", datasetId: "d" };
  assert.throws(() => pure.evaluationRunInputSchema.parse({ ...base, evaluators: [{ type: "regex", pattern: "(" }] }), /not a valid regular expression/);
  assert.throws(() => pure.evaluationRunInputSchema.parse({ ...base, evaluators: [{ type: "json" }, { type: "json" }] }), /each evaluator once/);
  assert.throws(() => pure.evaluationRunInputSchema.parse({ ...base, evaluators: [{ type: "llmJudge", criteria: "" }] }), /good answer/);
  assert.throws(() => pure.evaluationRunInputSchema.parse({ ...base, evaluators: [] }), /at least one/);
});

test("judge verdicts are read strictly", () => {
  assert.deepEqual(pure.parseJudgeVerdict('Sure. {"pass": true, "reason": "Correct"}'), { type: "llmJudge", passed: true, reason: "Correct" });
  assert.equal(pure.parseJudgeVerdict('{"pass": "yes"}').passed, false);
  assert.match(pure.parseJudgeVerdict("I think it passes").reason, /clear verdict/);
  const prompt = pure.judgePrompt("Be polite", { input: "Q", expected: "", output: "A" });
  assert.match(prompt.system, /Be polite/);
  assert.match(prompt.user, /no reference answer/);
});

test("CSV import reads headers, quotes and new lines; export round-trips", () => {
  const csv = 'question,answer\r\n"Hello, world","Say ""hi""\nback"\r\n,skipped\nSecond,\n';
  const { rows, skipped } = pure.datasetRowsFromCsv(csv);
  assert.deepEqual(rows, [{ input: "Hello, world", expected: 'Say "hi"\nback' }, { input: "Second", expected: "" }]);
  assert.equal(skipped, 1);
  assert.deepEqual(pure.datasetRowsFromCsv("a,b\nc,d").rows, [{ input: "a", expected: "b" }, { input: "c", expected: "d" }]);
  assert.deepEqual(pure.datasetRowsFromCsv(pure.datasetRowsToCsv(rows)).rows, rows);
});

test("summaries and comparisons", () => {
  const row = (rowId, passed, status = "done", elapsedMs = 100) => ({ rowId, index: 0, input: rowId, expected: "", status, scores: passed ? [{ type: "contains", passed: true }] : [{ type: "contains", passed: false }], passed, elapsedMs });
  const summary = pure.summarizeResults([row("a", true, "done", 100), row("b", false, "done", 300), row("c", false, "error"), row("d", false, "pending")], [{ type: "contains" }]);
  assert.equal(summary.total, 4);
  assert.equal(summary.completed, 3);
  assert.equal(summary.errors, 1);
  assert.equal(summary.passed, 1);
  assert.equal(summary.byEvaluator[0].passed, 1);
  assert.equal(summary.averageMs, 200);
  const comparison = pure.compareRuns([row("a", true), row("b", false), row("x", true)], [row("a", false), row("b", true), row("y", true)]);
  assert.deepEqual(comparison.rows.map((item) => item.change), ["broke", "fixed", "only-a", "only-b"]);
  assert.equal(comparison.fixed, 1);
  assert.equal(comparison.broke, 1);
});

test("datasets keep row IDs across edits and stay inside their workspace", async () => {
  const dataset = await evaluations.createDataset("ws-ev", { name: "Basics", rows: [{ input: "one", expected: "1" }, { input: "two", expected: "2" }] });
  const [first, second] = dataset.rows;
  const updated = await evaluations.updateDataset("ws-ev", dataset.id, { name: "Basics", rows: [{ id: second.id, input: "two", expected: "2" }, { id: "made-up", input: "three" }] });
  assert.equal(updated.rows[0].id, second.id);
  assert.notEqual(updated.rows[1].id, "made-up");
  assert.ok(!updated.rows.some((row) => row.id === first.id));
  assert.equal((await evaluations.listDatasets("ws-ev")).find((item) => item.id === dataset.id).rowCount, 2);
  await assert.rejects(evaluations.getDataset("ws-other", dataset.id), { status: 404 });
  await assert.rejects(evaluations.createDataset("ws-ev", { name: "Bad", rows: [{ input: "  " }] }), /needs an input/);
});

test("a run scores every row through the job queue, and keeps going when one row fails", async () => {
  const flow = await createFlow("ws-ev", { name: "Echo", flowData: echoFlow });
  const dataset = await evaluations.createDataset("ws-ev", { name: "Echo set", rows: [
    { input: "hello", expected: "said: hello" },
    { input: "bye", expected: "said: hi" },
    { input: "json please", expected: "" },
  ] });
  const run = await evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: dataset.id, evaluators: [{ type: "contains" }, { type: "regex", pattern: "^You said" }] });
  assert.equal(run.status, "queued");
  assert.equal(run.name, "Echo on Echo set");
  await runJobs({ budgetMs: 30_000 });
  const { run: finished, results } = await evaluations.getEvaluationRun("ws-ev", run.id);
  assert.equal(finished.status, "done");
  assert.deepEqual(results.map((row) => row.output), ["You said: hello", "You said: bye", "You said: json please"]);
  assert.deepEqual(results.map((row) => row.passed), [true, false, false]);
  assert.match(results[2].scores[0].reason, /no expected output/);
  assert.equal(finished.summary.passed, 1);
  assert.deepEqual(finished.summary.byEvaluator.map((item) => [item.type, item.passed]), [["contains", 1], ["regex", 3]]);
  assert.ok(results.every((row) => row.executionId));
  // Evaluation chats are not left in the flow's Conversations.
  assert.equal(collections.get("chat_messages").docs.filter((message) => message.chatflowid === flow.id).length, 0);
  // Monthly allowances: one evaluation run, and one message per row.
  const usage = collections.get("usage_counters").docs[0];
  assert.equal(usage.evaluationRuns, 1);
  assert.equal(usage.predictions, 3);
});

test("a run carries on in a new job when the time budget runs out, and can be cancelled", async () => {
  const flow = await createFlow("ws-ev", { name: "Echo 2", flowData: echoFlow });
  const dataset = await evaluations.createDataset("ws-ev", { name: "Five", rows: Array.from({ length: 5 }, (_, i) => ({ input: `q${i}`, expected: `q${i}` })) });
  evaluations.evaluationDeps.budgetMs = 0;
  evaluations.evaluationDeps.concurrency = 1;
  try {
    const run = await evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: dataset.id, evaluators: [{ type: "contains" }] });
    // With no budget, each job does nothing and queues the next; the run stays open.
    await runJobs({ maxJobs: 1 });
    assert.equal((await evaluations.getEvaluationRun("ws-ev", run.id)).run.status, "running");
    evaluations.evaluationDeps.budgetMs = 60_000;
    await runJobs({ maxJobs: 1 });
    const done = await evaluations.getEvaluationRun("ws-ev", run.id);
    assert.equal(done.run.status, "done");
    assert.equal(done.run.summary.passed, 5);

    const second = await evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: dataset.id, evaluators: [{ type: "contains" }] });
    await evaluations.cancelEvaluationRun("ws-ev", second.id);
    await runJobs({ maxJobs: 5 });
    const cancelled = await evaluations.getEvaluationRun("ws-ev", second.id);
    assert.equal(cancelled.run.status, "cancelled");
    assert.ok(cancelled.results.every((row) => row.status === "pending"));
    await assert.rejects(evaluations.cancelEvaluationRun("ws-ev", second.id), { status: 409 });
    await evaluations.deleteEvaluationRun("ws-ev", second.id);
    await assert.rejects(evaluations.getEvaluationRun("ws-ev", second.id), { status: 404 });
  } finally {
    evaluations.evaluationDeps.budgetMs = 150_000;
    evaluations.evaluationDeps.concurrency = 3;
  }
});

test("the LLM judge gets the row and its verdict is recorded; a judge error fails only that score", async () => {
  const flow = await createFlow("ws-ev", { name: "Echo 3", flowData: echoFlow });
  const dataset = await evaluations.createDataset("ws-ev", { name: "Judge", rows: [{ input: "polite", expected: "" }, { input: "rude", expected: "" }] });
  const key = await createCredential("ws-ev", { name: "OpenAI", provider: "openai", fields: { apiKey: "sk-1" } });
  const seen = [];
  const original = evaluations.evaluationDeps.judge;
  evaluations.evaluationDeps.judge = async (evaluator, credentials, prompt) => {
    seen.push({ evaluator, credentials, prompt });
    if (prompt.user.includes("rude")) throw new Error("model overloaded");
    return '{"pass": true, "reason": "Polite enough"}';
  };
  try {
    const run = await evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: dataset.id, evaluators: [{ type: "llmJudge", credentialId: key.id, model: "gpt-x", criteria: "Must be polite" }] });
    await runJobs({ budgetMs: 30_000 });
    const { results } = await evaluations.getEvaluationRun("ws-ev", run.id);
    assert.equal(seen[0].credentials[key.id].apiKey, "sk-1");
    assert.match(seen[0].prompt.system, /Must be polite/);
    assert.deepEqual(results[0].scores, [{ type: "llmJudge", passed: true, reason: "Polite enough" }]);
    assert.equal(results[1].status, "done");
    assert.match(results[1].scores[0].reason, /judge could not run/);
    await assert.rejects(evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: dataset.id, evaluators: [{ type: "llmJudge", provider: "anthropic", credentialId: key.id, criteria: "x" }] }), /another provider/);
  } finally {
    evaluations.evaluationDeps.judge = original;
  }
});

test("runs need a flow and a non-empty dataset from the same workspace", async () => {
  const flow = await createFlow("ws-ev", { name: "Echo 4", flowData: echoFlow });
  const empty = await evaluations.createDataset("ws-ev", { name: "Empty" });
  await assert.rejects(evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: empty.id, evaluators: [{ type: "json" }] }), /no rows/);
  await assert.rejects(evaluations.createEvaluationRun("ws-other", { userId: "u1" }, { flowId: flow.id, datasetId: empty.id, evaluators: [{ type: "json" }] }), /Choose a flow/);
});

test("rows left by a stopped worker are run again once their claim is stale; fresh claims make the next job wait", async () => {
  const flow = await createFlow("ws-ev", { name: "Echo 5", flowData: echoFlow });
  const dataset = await evaluations.createDataset("ws-ev", { name: "Two", rows: [{ input: "a", expected: "a" }, { input: "b", expected: "b" }] });
  const run = await evaluations.createEvaluationRun("ws-ev", { userId: "u1" }, { flowId: flow.id, datasetId: dataset.id, evaluators: [{ type: "contains" }] });
  const rows = collections.get("eval_results").docs.filter((row) => row.runId === run.id);
  rows[0].claimedAt = new Date(Date.now() - 10 * 60_000); // stale: its worker died long ago
  rows[1].claimedAt = new Date(); // fresh: maybe still running elsewhere
  await runJobs({ maxJobs: 1 });
  const after = await evaluations.getEvaluationRun("ws-ev", run.id);
  assert.equal(after.run.status, "running");
  assert.equal(after.results[0].status, "done");
  assert.equal(after.results[1].status, "pending");
  const next = collections.get("jobs").docs.find((job) => job.payload.runId === run.id && job.status === "queued");
  assert.ok(next.runAfter.getTime() - Date.now() > 4 * 60_000);
});
