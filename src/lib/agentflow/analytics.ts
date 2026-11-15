// Analytics providers (Phase 5): a finished run becomes a trace with one span per step, sent to Langfuse or
// LangSmith. This file only builds the payloads; src/lib/server/analytics.ts sends them. No server-only imports.

import type { AnalyticsProvider } from "@/lib/agentflow/credential-types";
import type { AgentflowEvent } from "@/lib/agentflow/engine";

/** Cloud hosts that need no entry in OUTBOUND_ALLOWED_HOSTS. Self-hosted addresses must be listed there. */
export const ANALYTICS_CLOUD_HOSTS: Record<AnalyticsProvider, string[]> = {
  langfuse: ["cloud.langfuse.com", "us.cloud.langfuse.com", "eu.cloud.langfuse.com", "hipaa.cloud.langfuse.com"],
  langsmith: ["api.smith.langchain.com", "eu.api.smith.langchain.com"],
};

export const ANALYTICS_DEFAULT_URL: Record<AnalyticsProvider, string> = {
  langfuse: "https://cloud.langfuse.com",
  langsmith: "https://api.smith.langchain.com",
};

/** Text sent per field is capped, so one huge answer or document cannot make a payload too large to accept. */
export const MAX_TRACE_TEXT = 20_000;
const MAX_SPANS = 200;

export type TraceSpan = {
  id: string;
  name: string;
  nodeId: string;
  nodeType: string;
  status: string;
  input?: string;
  output?: string;
  error?: string;
  startTime: Date;
  endTime: Date;
  metadata: Record<string, string | number | boolean>;
};

export type RunTrace = {
  id: string;
  name: string;
  flowId: string;
  executionId: string;
  chatId: string;
  sessionId: string;
  input: string;
  output: string;
  /** Set when the run failed; the trace is still sent. */
  error?: string;
  status: string;
  startTime: Date;
  endTime: Date;
  tags: string[];
  spans: TraceSpan[];
};

type IdFactory = () => string;
const randomId: IdFactory = () => globalThis.crypto.randomUUID();

const clip = (value: string | undefined): string | undefined => value === undefined ? undefined : value.length > MAX_TRACE_TEXT ? `${value.slice(0, MAX_TRACE_TEXT)}… [cut]` : value;

/**
 * Builds the trace for a run from its steps. Steps without timing get the run's start time; a span never ends
 * before it starts, and the trace covers every span.
 */
export function buildRunTrace(
  run: {
    flowId: string;
    flowName: string;
    executionId: string;
    chatId: string;
    sessionId: string;
    question: string;
    answer: string;
    error?: string;
    status: string;
    startedAt: Date;
    endedAt: Date;
    executed: AgentflowEvent[];
    categories?: string[];
    chatType?: string;
  },
  newId: IdFactory = randomId,
): RunTrace {
  let runStart = run.startedAt.getTime();
  let runEnd = Math.max(run.endedAt.getTime(), runStart);
  const spans: TraceSpan[] = run.executed.slice(0, MAX_SPANS).map((event) => {
    const parsed = event.startedAt ? Date.parse(event.startedAt) : Number.NaN;
    const start = Number.isFinite(parsed) ? parsed : runStart;
    const end = start + Math.max(0, event.elapsedMs ?? 0);
    runStart = Math.min(runStart, start);
    runEnd = Math.max(runEnd, end);
    const metadata: TraceSpan["metadata"] = { nodeId: event.nodeId, nodeType: event.nodeType, status: event.status };
    if (event.branch) metadata.branch = event.branch;
    if (event.usedTools?.length) metadata.tools = event.usedTools.join(", ");
    if (event.sources?.length) metadata.sources = event.sources.map((source) => source.name).join(", ").slice(0, 1000);
    if (event.parentNodeId) metadata.parentNodeId = event.parentNodeId;
    if (event.iterationIndex !== undefined) metadata.iterationIndex = event.iterationIndex;
    return {
      id: newId(),
      name: event.label || event.nodeType,
      nodeId: event.nodeId,
      nodeType: event.nodeType,
      status: event.status,
      ...(event.input !== undefined ? { input: clip(event.input) } : {}),
      ...(event.output !== undefined ? { output: clip(event.output) } : {}),
      ...(event.error ? { error: clip(event.error) } : {}),
      startTime: new Date(start),
      endTime: new Date(end),
      metadata,
    };
  });
  return {
    id: newId(),
    name: run.flowName || "Agentflow run",
    flowId: run.flowId,
    executionId: run.executionId,
    chatId: run.chatId,
    sessionId: run.sessionId,
    input: clip(run.question) ?? "",
    output: clip(run.answer) ?? "",
    ...(run.error ? { error: clip(run.error) } : {}),
    status: run.status,
    startTime: new Date(runStart),
    endTime: new Date(runEnd),
    tags: ["agent-creator", ...(run.chatType ? [run.chatType.toLowerCase()] : []), ...(run.categories ?? [])],
    spans,
  };
}

const failed = (status: string) => status === "ERROR" || status === "TIMEOUT";

/** Body for Langfuse's ingestion API (POST {host}/api/public/ingestion, basic auth public:secret key). */
export function langfuseIngestionBody(trace: RunTrace, options: { release?: string } = {}, newId: IdFactory = randomId) {
  const now = new Date().toISOString();
  const batch: Record<string, unknown>[] = [{
    id: newId(),
    type: "trace-create",
    timestamp: now,
    body: {
      id: trace.id,
      name: trace.name,
      timestamp: trace.startTime.toISOString(),
      input: trace.input,
      output: trace.error ? trace.error : trace.output,
      sessionId: trace.sessionId,
      tags: trace.tags,
      ...(options.release ? { release: options.release } : {}),
      metadata: { flowId: trace.flowId, executionId: trace.executionId, chatId: trace.chatId, status: trace.status },
    },
  }];
  for (const span of trace.spans) {
    batch.push({
      id: newId(),
      type: "span-create",
      timestamp: now,
      body: {
        id: span.id,
        traceId: trace.id,
        name: span.name,
        startTime: span.startTime.toISOString(),
        endTime: span.endTime.toISOString(),
        ...(span.input !== undefined ? { input: span.input } : {}),
        ...(span.output !== undefined ? { output: span.output } : {}),
        level: failed(span.status) ? "ERROR" : span.status === "WAITING" ? "WARNING" : "DEFAULT",
        ...(span.error ? { statusMessage: span.error } : {}),
        metadata: span.metadata,
      },
    });
  }
  return { batch };
}

/** LangSmith's dotted_order part: start time as YYYYMMDDTHHMMSSffffffZ followed by the run ID. */
export function dottedOrderPart(time: Date, id: string): string {
  const iso = time.toISOString(); // 2026-11-15T14:03:09.123Z
  const stamp = iso.slice(0, 19).replace(/[-:]/g, "");
  return `${stamp}${iso.slice(20, 23)}000Z${id}`;
}

/** Body for LangSmith's batch API (POST {endpoint}/runs/batch, header x-api-key). Project defaults to "default". */
export function langsmithBatchBody(trace: RunTrace, options: { project?: string } = {}) {
  const project = options.project?.trim() || "default";
  const rootOrder = dottedOrderPart(trace.startTime, trace.id);
  const root = {
    id: trace.id,
    trace_id: trace.id,
    dotted_order: rootOrder,
    name: trace.name,
    run_type: "chain",
    inputs: { question: trace.input },
    outputs: { text: trace.output },
    start_time: trace.startTime.toISOString(),
    end_time: trace.endTime.toISOString(),
    ...(trace.error ? { error: trace.error } : {}),
    session_name: project,
    tags: trace.tags,
    extra: { metadata: { flowId: trace.flowId, executionId: trace.executionId, chatId: trace.chatId, sessionId: trace.sessionId, status: trace.status } },
  };
  // Children sort by start time, and LangSmith needs each child's order key to come after its parent's.
  const children = [...trace.spans].sort((a, b) => a.startTime.getTime() - b.startTime.getTime()).map((span) => ({
    id: span.id,
    trace_id: trace.id,
    parent_run_id: trace.id,
    dotted_order: `${rootOrder}.${dottedOrderPart(span.startTime, span.id)}`,
    name: span.name,
    run_type: runTypeOf(span.nodeType),
    inputs: { input: span.input ?? "" },
    outputs: { output: span.output ?? "" },
    start_time: span.startTime.toISOString(),
    end_time: span.endTime.toISOString(),
    ...(span.error ? { error: span.error } : failed(span.status) ? { error: span.status } : {}),
    session_name: project,
    extra: { metadata: span.metadata },
  }));
  return { post: [root, ...children] };
}

function runTypeOf(nodeType: string): string {
  if (nodeType === "llm" || nodeType === "agent" || nodeType === "conditionAgent") return "llm";
  if (nodeType === "retriever") return "retriever";
  if (nodeType === "tool" || nodeType === "http" || nodeType === "customFunction") return "tool";
  return "chain";
}

/** Whether a provider's host may be called: its cloud hosts always, anything else only when listed. */
export function analyticsHostAllowed(provider: AnalyticsProvider, hostname: string, allowedHosts: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return ANALYTICS_CLOUD_HOSTS[provider].includes(host) || allowedHosts.map((item) => item.toLowerCase()).includes(host);
}
