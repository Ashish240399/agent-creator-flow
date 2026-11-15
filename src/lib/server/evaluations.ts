import "server-only";

// Evaluations (Phase 5): datasets, and runs of a flow over a dataset scored by evaluators. A run is a job on the
// durable queue: rows are claimed one at a time and saved as they finish, so a run cut off by a timeout carries on
// where it stopped. Each row runs the real flow, and counts as a message on the owner's plan.

import { randomUUID } from "node:crypto";
import vm from "node:vm";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  datasetInputSchema,
  evaluationRunInputSchema,
  judgePrompt,
  MAX_DATASET_ROWS,
  parseJudgeVerdict,
  scoreDeterministic,
  summarizeResults,
  type DatasetRow,
  type EvaluatorConfig,
  type RowResult,
  type RunSummary,
  type Score,
} from "@/lib/agentflow/evaluations";
import { readFlowConfig } from "@/lib/agentflow/flow-config";
import { createChatModel, type EngineCredential } from "@/lib/agentflow/models";
import { startFormOf } from "@/lib/agentflow/start-form";
import { consumeUsage } from "@/lib/server/billing";
import { deleteConversations } from "@/lib/server/chat-messages";
import { AppError } from "@/lib/server/errors";
import { prepareFlowRun, predictionRequestSchema, safeErrorMessage } from "@/lib/server/flow-runner";
import { getFlow } from "@/lib/server/flows";
import { enqueueJob } from "@/lib/server/jobs";
import { getDatabase } from "@/lib/server/mongo";
import { credentialProviderOf, resolveCredentialSecrets } from "@/lib/server/workspace-resources";

export const EVALUATION_JOB = "evaluations.run";

export type DatasetRecord = {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  rows: DatasetRow[];
  createdAt: Date;
  updatedAt: Date;
};

export type DatasetSummary = Omit<DatasetRecord, "rows" | "workspaceId"> & { rowCount: number };

export type RunStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export type EvaluationRunRecord = {
  id: string;
  workspaceId: string;
  name: string;
  flowId: string;
  flowName: string;
  datasetId: string;
  datasetName: string;
  evaluators: EvaluatorConfig[];
  status: RunStatus;
  error?: string;
  summary: RunSummary;
  createdBy: string;
  createdAt: Date;
  startedAt?: Date;
  finishedAt?: Date;
};

type ResultRecord = RowResult & { runId: string; workspaceId: string; claimedAt?: Date };

/** Swappable in tests: the judge model call and the clock budget. */
export const evaluationDeps = {
  judge: async (evaluator: Extract<EvaluatorConfig, { type: "llmJudge" }>, credentials: Record<string, EngineCredential>, prompt: { system: string; user: string }): Promise<string> => {
    const model = createChatModel({ config: { provider: evaluator.provider, model: evaluator.model || undefined, credentialId: evaluator.credentialId || undefined, temperature: 0, reasoningEffort: "low" }, credentials, maxTokens: 400 });
    const response = await model.invoke([new SystemMessage(prompt.system), new HumanMessage(prompt.user)], { signal: AbortSignal.timeout(60_000) });
    const content = response.content;
    return typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part === "object" && part && "text" in part ? String(part.text) : "")).join("") : "";
  },
  /** Rows start only while this much of the job's time is left unused. */
  budgetMs: 150_000,
  rowTimeoutMs: 120_000,
  concurrency: 3,
};

/** A row claimed this long ago whose worker stopped is run again. */
const STALE_ROW_MS = 5 * 60_000;

let indexes: Promise<void> | undefined;
async function collections() {
  const db = await getDatabase();
  const datasets = db.collection<DatasetRecord>("eval_datasets");
  const runs = db.collection<EvaluationRunRecord>("eval_runs");
  const results = db.collection<ResultRecord>("eval_results");
  indexes ??= Promise.all([
    datasets.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    datasets.createIndex({ workspaceId: 1, updatedAt: -1 }),
    runs.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    runs.createIndex({ workspaceId: 1, createdAt: -1 }),
    results.createIndex({ runId: 1, index: 1 }, { unique: true }),
    results.createIndex({ runId: 1, status: 1, index: 1 }),
  ]).then(() => undefined);
  await indexes;
  return { datasets, runs, results };
}

// ----- Datasets -----

function withRowIds(rows: z.infer<typeof datasetInputSchema>["rows"], existing: DatasetRow[] = []): DatasetRow[] {
  const known = new Set(existing.map((row) => row.id));
  const seen = new Set<string>();
  return rows.map((row) => {
    // Rows keep their ID across edits, so two runs of the same dataset line up row by row.
    const id = row.id && known.has(row.id) && !seen.has(row.id) ? row.id : randomUUID();
    seen.add(id);
    return { id, input: row.input, expected: row.expected };
  });
}

export async function listDatasets(workspaceId: string): Promise<DatasetSummary[]> {
  const rows = await (await collections()).datasets.find({ workspaceId }, { projection: { _id: 0, workspaceId: 0 } }).sort({ updatedAt: -1 }).toArray();
  return rows.map(({ rows: items, ...rest }) => ({ ...rest, rowCount: items.length }));
}

export async function getDataset(workspaceId: string, id: string): Promise<Omit<DatasetRecord, "workspaceId">> {
  const dataset = await (await collections()).datasets.findOne({ workspaceId, id }, { projection: { _id: 0, workspaceId: 0 } });
  if (!dataset) throw new AppError("Dataset not found", 404);
  return dataset;
}

export async function createDataset(workspaceId: string, input: unknown): Promise<Omit<DatasetRecord, "workspaceId">> {
  const data = datasetInputSchema.parse(input);
  const now = new Date();
  const record: DatasetRecord = { id: randomUUID(), workspaceId, name: data.name, description: data.description, rows: withRowIds(data.rows), createdAt: now, updatedAt: now };
  await (await collections()).datasets.insertOne(record);
  const { workspaceId: _omit, ...rest } = record;
  void _omit;
  return rest;
}

export async function updateDataset(workspaceId: string, id: string, input: unknown): Promise<Omit<DatasetRecord, "workspaceId">> {
  const data = datasetInputSchema.parse(input);
  const { datasets } = await collections();
  const current = await datasets.findOne({ workspaceId, id });
  if (!current) throw new AppError("Dataset not found", 404);
  const result = await datasets.findOneAndUpdate(
    { workspaceId, id },
    { $set: { name: data.name, description: data.description, rows: withRowIds(data.rows, current.rows), updatedAt: new Date() } },
    { returnDocument: "after", projection: { _id: 0, workspaceId: 0 } },
  );
  if (!result) throw new AppError("Dataset not found", 404);
  return result;
}

/** Runs made from the dataset stay: they keep a copy of each row they scored. */
export async function deleteDataset(workspaceId: string, id: string): Promise<void> {
  const result = await (await collections()).datasets.deleteOne({ workspaceId, id });
  if (!result.deletedCount) throw new AppError("Dataset not found", 404);
}

// ----- Runs -----

export async function createEvaluationRun(workspaceId: string, actor: { userId: string }, input: unknown): Promise<Omit<EvaluationRunRecord, "workspaceId">> {
  const data = evaluationRunInputSchema.parse(input);
  const flow = await getFlow(workspaceId, data.flowId);
  if (!flow) throw new AppError("Choose a flow from this workspace", 400);
  const { datasets, runs, results } = await collections();
  const dataset = await datasets.findOne({ workspaceId, id: data.datasetId });
  if (!dataset) throw new AppError("Choose a dataset from this workspace", 400);
  if (!dataset.rows.length) throw new AppError("This dataset has no rows yet", 400);
  if (dataset.rows.length > MAX_DATASET_ROWS) throw new AppError(`A run can score up to ${MAX_DATASET_ROWS} rows`, 400);
  for (const evaluator of data.evaluators) {
    if (evaluator.type === "llmJudge" && evaluator.credentialId && await credentialProviderOf(workspaceId, evaluator.credentialId) !== evaluator.provider) {
      throw new AppError("The judge's credential doesn't exist or is for another provider", 400);
    }
  }
  // The plan's monthly allowance of evaluation runs; each row also counts as a message when it runs.
  await consumeUsage(workspaceId, "evaluationRuns");

  const now = new Date();
  const run: EvaluationRunRecord = {
    id: randomUUID(),
    workspaceId,
    name: data.name || `${flow.name} on ${dataset.name}`,
    flowId: flow.id,
    flowName: flow.name,
    datasetId: dataset.id,
    datasetName: dataset.name,
    evaluators: data.evaluators,
    status: "queued",
    summary: summarizeResults(dataset.rows.map(() => ({ status: "pending" as const, scores: [], passed: false })), data.evaluators),
    createdBy: actor.userId,
    createdAt: now,
  };
  await runs.insertOne(run);
  // A copy of each row, so editing the dataset later doesn't change what this run scored.
  await results.insertMany(dataset.rows.map((row, index) => ({ runId: run.id, workspaceId, rowId: row.id, index, input: row.input, expected: row.expected, status: "pending" as const, scores: [], passed: false })));
  await enqueueJob(EVALUATION_JOB, workspaceId, { runId: run.id }, { maxAttempts: 5 });
  const { workspaceId: _omit, ...rest } = run;
  void _omit;
  return rest;
}

export async function listEvaluationRuns(workspaceId: string, options: { flowId?: string } = {}): Promise<Omit<EvaluationRunRecord, "workspaceId">[]> {
  return (await collections()).runs.find({ workspaceId, ...(options.flowId ? { flowId: options.flowId } : {}) }, { projection: { _id: 0, workspaceId: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
}

export async function getEvaluationRun(workspaceId: string, id: string): Promise<{ run: Omit<EvaluationRunRecord, "workspaceId">; results: RowResult[] }> {
  const { runs, results } = await collections();
  const run = await runs.findOne({ workspaceId, id }, { projection: { _id: 0, workspaceId: 0 } });
  if (!run) throw new AppError("Evaluation run not found", 404);
  const rows = await results.find({ runId: id, workspaceId }, { projection: { _id: 0, runId: 0, workspaceId: 0, claimedAt: 0 } }).sort({ index: 1 }).toArray();
  return { run, results: rows };
}

/** Stops a queued or running run after the rows in progress. Finished rows are kept. */
export async function cancelEvaluationRun(workspaceId: string, id: string): Promise<void> {
  const { runs } = await collections();
  const run = await runs.findOne({ workspaceId, id });
  if (!run) throw new AppError("Evaluation run not found", 404);
  if (run.status !== "queued" && run.status !== "running") throw new AppError("This run has already finished", 409);
  await runs.updateOne({ workspaceId, id }, { $set: { status: "cancelled", finishedAt: new Date() } });
  await refreshSummary(workspaceId, id);
}

export async function deleteEvaluationRun(workspaceId: string, id: string): Promise<void> {
  const { runs, results } = await collections();
  const result = await runs.deleteOne({ workspaceId, id });
  if (!result.deletedCount) throw new AppError("Evaluation run not found", 404);
  await results.deleteMany({ runId: id, workspaceId });
}

async function refreshSummary(workspaceId: string, runId: string): Promise<RunSummary> {
  const { runs, results } = await collections();
  const run = await runs.findOne({ workspaceId, id: runId });
  const rows = await results.find({ runId, workspaceId }, { projection: { status: 1, scores: 1, passed: 1, elapsedMs: 1 } }).toArray();
  const summary = summarizeResults(rows.map((row) => ({ ...row, status: row.status === "pending" ? "pending" : row.status })), run?.evaluators ?? []);
  await runs.updateOne({ workspaceId, id: runId }, { $set: { summary } });
  return summary;
}

/** Runs a pattern with a 100 ms limit, so a pattern that backtracks forever cannot hang the worker. */
function regexTest(pattern: string, flags: string, text: string): boolean {
  return Boolean(vm.runInNewContext("new RegExp(pattern, flags).test(text)", { pattern, flags, text: text.slice(0, 20_000) }, { timeout: 100 }));
}

async function scoreRow(workspaceId: string, evaluators: EvaluatorConfig[], row: { input: string; expected: string; output: string }): Promise<Score[]> {
  const scores: Score[] = [];
  for (const evaluator of evaluators) {
    if (evaluator.type !== "llmJudge") {
      scores.push(scoreDeterministic(evaluator, row.output, row.expected, regexTest));
      continue;
    }
    try {
      const credentials = evaluator.credentialId ? await resolveCredentialSecrets(workspaceId, new Set([evaluator.credentialId])) : {};
      scores.push(parseJudgeVerdict(await evaluationDeps.judge(evaluator, credentials, judgePrompt(evaluator.criteria, row))));
    } catch (error) {
      scores.push({ type: "llmJudge", passed: false, reason: `The judge could not run: ${error instanceof AppError ? error.message : safeErrorMessage(error)}`.slice(0, 300) });
    }
  }
  return scores;
}

/** Runs the flow on one row and scores the answer. */
async function evaluateRow(run: EvaluationRunRecord, row: ResultRecord): Promise<Partial<ResultRecord>> {
  const flow = await getFlow(run.workspaceId, run.flowId);
  if (!flow) throw new AppError("The flow was deleted", 400);
  const started = Date.now();
  let chatId: string | undefined;
  try {
    let request;
    if (startFormOf(flow.flowData)) {
      // A form flow takes the row's input as a JSON object of the form's answers.
      let form: unknown;
      try { form = JSON.parse(row.input); } catch { throw new AppError("This flow starts with a form: write the row's input as a JSON object of its answers", 400); }
      request = predictionRequestSchema.parse({ form });
    } else {
      request = predictionRequestSchema.parse({ question: row.input });
    }
    const prepared = await prepareFlowRun({ flow, config: readFlowConfig(flow.config), workspaceId: run.workspaceId, internal: true, corsHeaders: {} }, request, AbortSignal.timeout(evaluationDeps.rowTimeoutMs));
    chatId = prepared.chatId;
    const outcome = await prepared.run();
    const elapsedMs = Date.now() - started;
    if (outcome.action) return { status: "error", error: "The flow paused for human input, which an evaluation can't answer", scores: [], passed: false, elapsedMs, executionId: outcome.executionId };
    const scores = await scoreRow(run.workspaceId, run.evaluators, { input: row.input, expected: row.expected, output: outcome.text });
    return { status: "done", output: outcome.text.slice(0, 20_000), scores, passed: scores.every((score) => score.passed), elapsedMs, executionId: outcome.executionId };
  } catch (error) {
    // A row that fails (bad key, timeout, plan limit) is recorded as an error; the run carries on.
    return { status: "error", error: (error instanceof AppError ? error.message : safeErrorMessage(error)).slice(0, 500), scores: [], passed: false, elapsedMs: Date.now() - started };
  } finally {
    // Evaluation chats would crowd the flow's Conversations; the execution stays, linked from the result.
    if (chatId) await deleteConversations(run.workspaceId, run.flowId, chatId).catch(() => undefined);
  }
}

async function claimRow(runId: string, workspaceId: string, now: Date): Promise<ResultRecord | null> {
  const { results } = await collections();
  return results.findOneAndUpdate(
    { runId, workspaceId, $or: [{ status: "pending", claimedAt: { $exists: false } }, { status: "pending", claimedAt: { $lt: new Date(now.getTime() - STALE_ROW_MS) } }] },
    { $set: { claimedAt: now } },
    { sort: { index: 1 }, returnDocument: "after" },
  );
}

/**
 * The job: works through the run's rows, a few at a time, until none are left or the time budget is used, then
 * queues a follow-up job for the rest. Safe to run twice at once: each row is claimed by one worker.
 */
export async function processEvaluationRun(workspaceId: string, runId: string): Promise<{ remaining: number }> {
  const { runs, results } = await collections();
  const run = await runs.findOne({ workspaceId, id: runId });
  if (!run || run.status === "cancelled" || run.status === "done" || run.status === "failed") return { remaining: 0 };
  if (run.status === "queued") await runs.updateOne({ workspaceId, id: runId }, { $set: { status: "running", startedAt: new Date() } });

  const started = Date.now();
  // Set when a worker found nothing it could claim: the rows left are held by another worker, maybe a stopped one.
  let blocked = false;
  const cancelled = async () => (await runs.findOne({ workspaceId, id: runId }, { projection: { status: 1 } }))?.status === "cancelled";
  const worker = async () => {
    while (Date.now() - started < evaluationDeps.budgetMs) {
      if (await cancelled()) return;
      const row = await claimRow(runId, workspaceId, new Date());
      if (!row) { blocked = true; return; }
      const outcome = await evaluateRow(run, row);
      await results.updateOne({ runId, workspaceId, index: row.index }, { $set: outcome, $unset: { claimedAt: "" } });
      await refreshSummary(workspaceId, runId);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, evaluationDeps.concurrency) }, worker));

  if (await cancelled()) return { remaining: 0 };
  const remaining = await results.countDocuments({ runId, workspaceId, status: "pending" });
  if (remaining > 0) {
    // More rows than the time budget allowed: carry on in a new job now. If the rest are held by another worker,
    // wait until a stopped worker's claims go stale rather than spinning.
    await enqueueJob(EVALUATION_JOB, workspaceId, { runId }, { maxAttempts: 5, delayMs: blocked ? STALE_ROW_MS : 0 });
    return { remaining };
  }
  const summary = await refreshSummary(workspaceId, runId);
  await runs.updateOne({ workspaceId, id: runId }, { $set: { status: "done", finishedAt: new Date(), summary } });
  return { remaining: 0 };
}

/** Called when the job gives up: the run is marked failed with the reason, keeping the rows that finished. */
export async function failEvaluationRun(workspaceId: string, runId: string, message: string): Promise<void> {
  const { runs } = await collections();
  await runs.updateOne({ workspaceId, id: runId, status: { $in: ["queued", "running"] } }, { $set: { status: "failed", error: message.slice(0, 500), finishedAt: new Date() } });
  await refreshSummary(workspaceId, runId);
}

/** Whether any run in the workspace is still waiting or running, so a polling page keeps the worker going. */
export async function hasActiveRuns(workspaceId: string): Promise<boolean> {
  return Boolean(await (await collections()).runs.findOne({ workspaceId, status: { $in: ["queued", "running"] } }, { projection: { _id: 1 } }));
}
