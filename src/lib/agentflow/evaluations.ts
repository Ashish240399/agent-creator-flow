// Evaluations (Phase 5): datasets of inputs with expected answers, scoring rules ("evaluators"), and the maths for
// a run's results. Shared by the Evaluations page and the server. No server-only imports.

import { z } from "zod";
import { MODEL_PROVIDERS, type ModelProvider } from "@/lib/agentflow/credential-types";

export const MAX_DATASET_ROWS = 500;
export const MAX_ROW_TEXT = 4000;
export const MAX_REGEX_LENGTH = 200;

export const datasetRowSchema = z.object({
  id: z.string().min(1).max(60).optional(),
  input: z.string().max(MAX_ROW_TEXT).refine((value) => value.trim().length > 0, "Each row needs an input"),
  expected: z.string().max(MAX_ROW_TEXT).default(""),
});

export const datasetInputSchema = z.object({
  name: z.string().trim().min(1, "Name the dataset").max(100),
  description: z.string().trim().max(1000).default(""),
  rows: z.array(datasetRowSchema).max(MAX_DATASET_ROWS, `A dataset holds up to ${MAX_DATASET_ROWS} rows`).default([]),
});

export type DatasetRow = { id: string; input: string; expected: string };

export const EVALUATOR_TYPES = ["exactMatch", "contains", "regex", "json", "llmJudge"] as const;
export type EvaluatorType = (typeof EVALUATOR_TYPES)[number];

export const EVALUATOR_LABELS: Record<EvaluatorType, string> = {
  exactMatch: "Exact match",
  contains: "Contains expected",
  regex: "Matches pattern",
  json: "Valid JSON",
  llmJudge: "LLM judge",
};

export const EVALUATOR_HELP: Record<EvaluatorType, string> = {
  exactMatch: "The answer equals the expected output, ignoring spaces at the ends.",
  contains: "The answer contains the expected output somewhere.",
  regex: "The answer matches a regular expression.",
  json: "The answer is valid JSON (a fenced ```json block counts).",
  llmJudge: "A model reads the question, expected output and answer, and decides pass or fail by your criteria.",
};

const modelProviderIds = MODEL_PROVIDERS.map((item) => item.id) as [ModelProvider, ...ModelProvider[]];

export const evaluatorSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("exactMatch"), ignoreCase: z.boolean().default(true) }),
  z.object({ type: z.literal("contains"), ignoreCase: z.boolean().default(true) }),
  z.object({
    type: z.literal("regex"),
    pattern: z.string().min(1, "Enter a pattern").max(MAX_REGEX_LENGTH),
    ignoreCase: z.boolean().default(false),
  }),
  z.object({ type: z.literal("json") }),
  z.object({
    type: z.literal("llmJudge"),
    provider: z.enum(modelProviderIds).default("openai"),
    model: z.string().trim().max(100).default(""),
    credentialId: z.string().max(80).default(""),
    criteria: z.string().trim().min(1, "Write what a good answer must do").max(2000),
  }),
]);

export type EvaluatorConfig = z.infer<typeof evaluatorSchema>;

export const evaluationRunInputSchema = z.object({
  name: z.string().trim().max(100).default(""),
  flowId: z.string().min(1, "Choose a flow").max(120),
  datasetId: z.string().min(1, "Choose a dataset").max(120),
  evaluators: z.array(evaluatorSchema).min(1, "Choose at least one evaluator").max(EVALUATOR_TYPES.length)
    .refine((items) => new Set(items.map((item) => item.type)).size === items.length, "Use each evaluator once")
    .superRefine((items, context) => {
      items.forEach((item, index) => {
        if (item.type !== "regex") return;
        try { new RegExp(item.pattern, item.ignoreCase ? "i" : ""); } catch { context.addIssue({ code: "custom", path: [index, "pattern"], message: "The pattern is not a valid regular expression" }); }
      });
    }),
});

export type EvaluationRunInput = z.infer<typeof evaluationRunInputSchema>;

export type Score = { type: EvaluatorType; passed: boolean; reason?: string };

export type RowResult = {
  rowId: string;
  index: number;
  input: string;
  expected: string;
  status: "pending" | "done" | "error";
  output?: string;
  error?: string;
  scores: Score[];
  /** Every evaluator passed (false when the flow failed). */
  passed: boolean;
  elapsedMs?: number;
  executionId?: string;
};

export type RunSummary = {
  total: number;
  completed: number;
  errors: number;
  /** Rows where every evaluator passed, out of completed rows. */
  passed: number;
  passRate: number;
  byEvaluator: { type: EvaluatorType; passed: number; total: number; passRate: number }[];
  averageMs: number;
  medianMs: number;
  maxMs: number;
};

const normalize = (value: string, ignoreCase: boolean) => {
  const trimmed = value.replace(/\r\n/g, "\n").trim();
  return ignoreCase ? trimmed.toLowerCase() : trimmed;
};

/** Reads JSON from an answer, allowing a single fenced code block around it. */
export function parseJsonAnswer(output: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?```\s*$/i.exec(output);
  const text = (fenced ? fenced[1] : output).trim();
  if (!text) return { ok: false, reason: "The answer is empty" };
  try { return { ok: true, value: JSON.parse(text) }; } catch (error) { return { ok: false, reason: error instanceof Error ? error.message.slice(0, 200) : "Not JSON" }; }
}

/**
 * Scores an answer with a rule that needs no model. `regexTest` lets the server run patterns with a time limit, so
 * a pattern that backtracks forever cannot hang it.
 */
export function scoreDeterministic(
  evaluator: Exclude<EvaluatorConfig, { type: "llmJudge" }>,
  output: string,
  expected: string,
  regexTest: (pattern: string, flags: string, text: string) => boolean = (pattern, flags, text) => new RegExp(pattern, flags).test(text),
): Score {
  switch (evaluator.type) {
    case "exactMatch": {
      if (!expected.trim()) return { type: "exactMatch", passed: false, reason: "This row has no expected output" };
      const passed = normalize(output, evaluator.ignoreCase) === normalize(expected, evaluator.ignoreCase);
      return { type: "exactMatch", passed, ...(passed ? {} : { reason: "The answer differs from the expected output" }) };
    }
    case "contains": {
      if (!expected.trim()) return { type: "contains", passed: false, reason: "This row has no expected output" };
      const passed = normalize(output, evaluator.ignoreCase).includes(normalize(expected, evaluator.ignoreCase));
      return { type: "contains", passed, ...(passed ? {} : { reason: "The expected output is not in the answer" }) };
    }
    case "regex": {
      try {
        const passed = regexTest(evaluator.pattern, evaluator.ignoreCase ? "i" : "", output);
        return { type: "regex", passed, ...(passed ? {} : { reason: `No match for /${evaluator.pattern}/` }) };
      } catch (error) {
        return { type: "regex", passed: false, reason: error instanceof Error && /timed out/i.test(error.message) ? "The pattern took too long on this answer" : "The pattern could not be run" };
      }
    }
    case "json": {
      const parsed = parseJsonAnswer(output);
      return parsed.ok ? { type: "json", passed: true } : { type: "json", passed: false, reason: `Not valid JSON: ${parsed.reason}` };
    }
    default:
      return { type: (evaluator as { type: EvaluatorType }).type, passed: false, reason: "Unknown evaluator" };
  }
}

/** The judge's instructions. It must reply with JSON so the verdict can be read without guessing. */
export function judgePrompt(criteria: string, row: { input: string; expected: string; output: string }): { system: string; user: string } {
  return {
    system: [
      "You grade an AI assistant's answer. Decide whether it meets the criteria.",
      `Criteria:\n${criteria.trim()}`,
      'Reply with only JSON: {"pass": true or false, "reason": "one short sentence"}.',
    ].join("\n\n"),
    user: [
      `Question:\n${row.input.slice(0, MAX_ROW_TEXT)}`,
      row.expected.trim() ? `Expected answer (reference):\n${row.expected.slice(0, MAX_ROW_TEXT)}` : "There is no reference answer.",
      `Assistant's answer:\n${row.output.slice(0, 8000)}`,
    ].join("\n\n"),
  };
}

/** Reads the judge's reply. Anything that isn't a clear verdict fails the row, with the reason. */
export function parseJudgeVerdict(text: string): Score {
  const match = /\{[\s\S]*\}/.exec(text);
  if (match) {
    try {
      const value = JSON.parse(match[0]) as { pass?: unknown; passed?: unknown; reason?: unknown };
      const verdict = value.pass ?? value.passed;
      if (typeof verdict === "boolean") return { type: "llmJudge", passed: verdict, ...(typeof value.reason === "string" && value.reason.trim() ? { reason: value.reason.trim().slice(0, 300) } : {}) };
    } catch { /* fall through */ }
  }
  return { type: "llmJudge", passed: false, reason: `The judge did not give a clear verdict: ${text.trim().slice(0, 120) || "empty reply"}` };
}

/** Totals for a run's rows. */
export function summarizeResults(results: readonly Pick<RowResult, "status" | "scores" | "passed" | "elapsedMs">[], evaluators: readonly { type: EvaluatorType }[]): RunSummary {
  const finished = results.filter((row) => row.status !== "pending");
  const done = finished.filter((row) => row.status === "done");
  const times = done.map((row) => row.elapsedMs ?? 0).sort((a, b) => a - b);
  const passed = finished.filter((row) => row.passed).length;
  return {
    total: results.length,
    completed: finished.length,
    errors: finished.length - done.length,
    passed,
    passRate: finished.length ? passed / finished.length : 0,
    byEvaluator: evaluators.map(({ type }) => {
      const count = finished.filter((row) => row.scores.some((score) => score.type === type && score.passed)).length;
      return { type, passed: count, total: finished.length, passRate: finished.length ? count / finished.length : 0 };
    }),
    averageMs: times.length ? Math.round(times.reduce((sum, value) => sum + value, 0) / times.length) : 0,
    medianMs: times.length ? times[Math.floor((times.length - 1) / 2)] : 0,
    maxMs: times.length ? times[times.length - 1] : 0,
  };
}

export type RowComparison = { rowId: string; input: string; a?: RowResult; b?: RowResult; change: "fixed" | "broke" | "same" | "only-a" | "only-b" };

/** Lines two runs up by dataset row: which rows started passing ("fixed") or stopped ("broke") from A to B. */
export function compareRuns(a: readonly RowResult[], b: readonly RowResult[]): { rows: RowComparison[]; fixed: number; broke: number } {
  const byId = new Map(b.map((row) => [row.rowId, row]));
  const rows: RowComparison[] = a.map((left) => {
    const right = byId.get(left.rowId);
    byId.delete(left.rowId);
    if (!right) return { rowId: left.rowId, input: left.input, a: left, change: "only-a" };
    const change = left.passed === right.passed ? "same" : right.passed ? "fixed" : "broke";
    return { rowId: left.rowId, input: left.input, a: left, b: right, change };
  });
  for (const right of byId.values()) rows.push({ rowId: right.rowId, input: right.input, b: right, change: "only-b" });
  return { rows, fixed: rows.filter((row) => row.change === "fixed").length, broke: rows.filter((row) => row.change === "broke").length };
}

/** Parses CSV text (RFC 4180: quoted fields, doubled quotes, commas and new lines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((cell) => cell !== "")) rows.push(row);
  return rows;
}

const INPUT_HEADERS = ["input", "question", "prompt", "query"];
const EXPECTED_HEADERS = ["expected", "expected_output", "expected output", "answer", "reference", "output", "ideal"];

/**
 * Reads dataset rows from CSV. With a header row naming the columns (input/question, expected/answer), those columns
 * are used; otherwise the first column is the input and the second the expected output.
 */
export function datasetRowsFromCsv(text: string): { rows: { input: string; expected: string }[]; skipped: number; truncated: boolean } {
  const table = parseCsv(text);
  if (!table.length) return { rows: [], skipped: 0, truncated: false };
  const header = table[0].map((cell) => cell.trim().toLowerCase());
  let inputColumn = header.findIndex((cell) => INPUT_HEADERS.includes(cell));
  let expectedColumn = header.findIndex((cell) => EXPECTED_HEADERS.includes(cell));
  const hasHeader = inputColumn >= 0;
  if (!hasHeader) { inputColumn = 0; expectedColumn = 1; }
  const body = hasHeader ? table.slice(1) : table;
  const rows: { input: string; expected: string }[] = [];
  let skipped = 0;
  for (const cells of body) {
    const input = (cells[inputColumn] ?? "").trim();
    if (!input) { skipped += 1; continue; }
    rows.push({ input: input.slice(0, MAX_ROW_TEXT), expected: (expectedColumn >= 0 ? cells[expectedColumn] ?? "" : "").trim().slice(0, MAX_ROW_TEXT) });
  }
  return { rows: rows.slice(0, MAX_DATASET_ROWS), skipped, truncated: rows.length > MAX_DATASET_ROWS };
}

/** Writes rows as CSV with an input,expected header. */
export function datasetRowsToCsv(rows: readonly { input: string; expected: string }[]): string {
  const cell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  return ["input,expected", ...rows.map((row) => `${cell(row.input)},${cell(row.expected)}`)].join("\n");
}
