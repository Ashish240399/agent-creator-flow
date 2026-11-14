"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, Download, LoaderCircle, RefreshCw, Square, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { statusDotClasses, type NodeRunStatus } from "@/components/flow-nodes";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

type ToolCall = { name: string; args: Record<string, unknown>; output: string; rejected?: boolean };
type Step = {
  nodeId: string;
  nodeType: string;
  label: string;
  status: NodeRunStatus;
  input?: string;
  output?: string;
  branch?: string;
  state?: Record<string, string>;
  startedAt?: string;
  elapsedMs?: number;
  error?: string;
  sources?: { documentId: string; name: string; chunk: number }[];
  usedTools?: string[];
  toolCalls?: ToolCall[];
  action?: { message: string; type: string; toolCalls?: { name: string; args: Record<string, unknown> }[] };
  parentNodeId?: string;
  iterationIndex?: number;
};
type Summary = {
  id: string;
  agentflowId: string;
  sessionId: string;
  chatId: string;
  state: NodeRunStatus;
  question?: string;
  chatType?: "INTERNAL" | "EXTERNAL";
  stepCount: number;
  createdDate: string;
  updatedDate: string;
  action?: { id?: string; message: string; feedback?: boolean; buttons?: { type: "proceed" | "reject"; label: string }[] };
};
type Detail = Omit<Summary, "stepCount"> & { executionData: Step[]; flowState: Record<string, string> };
type Filters = { flowId: string; state: string; sessionId: string; from: string; to: string };

const STATES: NodeRunStatus[] = ["INPROGRESS", "WAITING", "FINISHED", "ERROR", "STOPPED", "TERMINATED", "TIMEOUT"];
const STATE_LABELS: Record<NodeRunStatus, string> = {
  INPROGRESS: "Running",
  WAITING: "Waiting for input",
  FINISHED: "Finished",
  ERROR: "Error",
  STOPPED: "Stopped",
  TERMINATED: "Terminated",
  TIMEOUT: "Timed out",
};
const EMPTY_FILTERS: Filters = { flowId: "", state: "", sessionId: "", from: "", to: "" };
const PAGE_SIZE = 25;

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error("Sign in on the builder page to see executions.");
  if (!response.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

function duration(from: string, to: string) {
  const ms = Math.max(0, new Date(to).getTime() - new Date(from).getTime());
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function StateBadge({ state }: { state: NodeRunStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
      <span className={cn("size-2 shrink-0 rounded-full", statusDotClasses[state])} />
      {STATE_LABELS[state] ?? state}
    </span>
  );
}

/** Groups the flat event list into top-level steps, with each Iteration's child steps under it by item. */
function buildTree(steps: Step[]) {
  const children = new Map<string, Map<number, Step[]>>();
  const top: Step[] = [];
  for (const step of steps) {
    if (step.parentNodeId) {
      const byItem = children.get(step.parentNodeId) ?? new Map<number, Step[]>();
      const index = step.iterationIndex ?? 0;
      byItem.set(index, [...(byItem.get(index) ?? []), step]);
      children.set(step.parentNodeId, byItem);
    } else {
      top.push(step);
    }
  }
  return { top, children };
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

function Pre({ value }: { value: string }) {
  let shown = value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === "object" && parsed !== null) shown = JSON.stringify(parsed, null, 2);
  } catch { /* plain text */ }
  return <pre className="max-h-64 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed wrap-break-word whitespace-pre-wrap">{shown}</pre>;
}

function StepCard({ step, nested }: { step: Step; nested?: Map<number, Step[]> }) {
  const [open, setOpen] = useState(step.status === "ERROR" || step.status === "WAITING");
  return (
    <li className="rounded-lg border bg-card">
      <button aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs" onClick={() => setOpen((value) => !value)} type="button">
        <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className={cn("size-2 shrink-0 rounded-full", statusDotClasses[step.status])} title={step.status} />
        <span className="min-w-0 truncate font-semibold">{step.label}</span>
        <Badge className="h-4 px-1.5 text-[9px]" variant="secondary">{step.nodeType}</Badge>
        {step.branch && <Badge className="h-4 px-1.5 text-[9px]" variant="outline">{step.branch}</Badge>}
        <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">{step.status === "WAITING" ? "waiting" : `${step.elapsedMs ?? 0} ms`}</span>
      </button>
      {open && (
        <div className="grid gap-3 border-t px-3 py-3 text-xs">
          {step.startedAt && <p className="text-[11px] text-muted-foreground">Started {formatDate(step.startedAt)} · node {step.nodeId}</p>}
          {step.error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-destructive">{step.error}</p>}
          {step.action && (
            <div className="rounded-md border border-pink-500/25 bg-pink-500/5 p-2">
              <strong className="font-semibold">Waiting for a person</strong>
              <p className="mt-1 whitespace-pre-wrap">{step.action.message}</p>
            </div>
          )}
          {step.input && step.nodeType !== "start" && <Block title="INPUT"><Pre value={step.input} /></Block>}
          {step.output !== undefined && step.output !== "" && <Block title="OUTPUT"><Pre value={step.output} /></Block>}
          {!!step.toolCalls?.length && (
            <Block title="TOOL CALLS">
              <ol className="grid gap-2">
                {step.toolCalls.map((call, index) => (
                  <li className="grid gap-1 rounded-md border p-2" key={`${call.name}-${index}`}>
                    <span className="font-mono font-semibold">{call.name}{call.rejected && <span className="ml-2 font-sans font-normal text-destructive">rejected</span>}</span>
                    <Pre value={JSON.stringify(call.args)} />
                    <Pre value={call.output} />
                  </li>
                ))}
              </ol>
            </Block>
          )}
          {!step.toolCalls?.length && !!step.usedTools?.length && <Block title="TOOLS"><p>{step.usedTools.join(", ")}</p></Block>}
          {!!step.sources?.length && (
            <Block title="SOURCES">
              <ul className="grid gap-0.5">{step.sources.map((source) => <li key={`${source.documentId}-${source.chunk}`}>{source.name}, chunk {source.chunk}</li>)}</ul>
            </Block>
          )}
          {step.state && Object.keys(step.state).length > 0 && (
            <Block title="FLOW STATE AFTER THIS STEP">
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[11px]">
                {Object.entries(step.state).map(([key, value]) => <div className="contents" key={key}><dt className="text-muted-foreground">{key}</dt><dd className="truncate" title={value}>{value || "—"}</dd></div>)}
              </dl>
            </Block>
          )}
          {nested && nested.size > 0 && (
            <Block title="ITERATION ITEMS">
              <div className="grid gap-2">
                {[...nested.entries()].sort(([a], [b]) => a - b).map(([index, items]) => (
                  <div className="grid gap-1.5 border-l-2 pl-3" key={index}>
                    <span className="text-[11px] font-medium text-muted-foreground">Item {index + 1}</span>
                    <ol className="grid gap-1.5">{items.map((item, position) => <StepCard key={`${item.nodeId}-${position}`} step={item} />)}</ol>
                  </div>
                ))}
              </div>
            </Block>
          )}
        </div>
      )}
    </li>
  );
}

/** How often an open run that is still going is reloaded. */
const LIVE_REFRESH_MS = 2000;

function ExecutionDetail({ id, flowName, onClose, onDeleted, onChanged }: { id: string; flowName: (flowId: string) => string; onClose: () => void; onDeleted: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "stop" | "proceed" | "reject">("");
  const [note, setNote] = useState("");

  const fetchDetail = useCallback(() => requestJson(`/api/executions/${encodeURIComponent(id)}`).then((result) => result.execution as Detail), [id]);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError("");
    setNote("");
    fetchDetail()
      .then((execution) => { if (!cancelled) setDetail(execution); })
      .catch((cause) => { if (!cancelled) setError(cause.message); });
    return () => { cancelled = true; };
  }, [fetchDetail]);

  // A run that is still going reloads by itself until it ends.
  const live = detail?.state === "INPROGRESS";
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      void fetchDetail().then((execution) => {
        setDetail(execution);
        if (execution.state !== "INPROGRESS") onChanged();
      }).catch(() => undefined);
    }, LIVE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [live, fetchDetail, onChanged]);

  const stop = async () => {
    if (!detail || !window.confirm(detail.state === "WAITING" ? "End this run? It will not be resumed." : "Stop this run?")) return;
    setBusy("stop"); setError("");
    try {
      await requestJson(`/api/executions/${encodeURIComponent(id)}/stop`, { method: "POST" });
      setDetail(await fetchDetail());
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not stop the run.");
    } finally {
      setBusy("");
    }
  };

  /** Answers the paused step here, as the chat would; the run continues in the same execution. */
  const answer = async (type: "proceed" | "reject") => {
    if (!detail?.action?.id) return;
    setBusy(type); setError("");
    try {
      await requestJson(`/api/v1/prediction/${encodeURIComponent(detail.agentflowId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: detail.chatId, streaming: false, humanInput: { type, actionId: detail.action.id, ...(note.trim() ? { feedback: note.trim() } : {}) } }),
      });
      setNote("");
      setDetail(await fetchDetail());
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not continue the run.");
      void fetchDetail().then(setDetail).catch(() => undefined);
    } finally {
      setBusy("");
    }
  };

  const tree = useMemo(() => buildTree(detail?.executionData ?? []), [detail]);

  const remove = async () => {
    if (!window.confirm("Delete this execution? This cannot be undone.")) return;
    try {
      await requestJson(`/api/executions/${encodeURIComponent(id)}`, { method: "DELETE" });
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the execution.");
    }
  };

  return (
    <section aria-label="Execution detail" className="grid min-w-0 content-start gap-4 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">EXECUTION</p>
          <h2 className="mt-1 truncate font-mono text-sm font-semibold" title={id}>{id}</h2>
        </div>
        <div className="flex shrink-0 gap-1">
          {(detail?.state === "INPROGRESS" || detail?.state === "WAITING") && <Button aria-label={detail.state === "WAITING" ? "End this run" : "Stop this run"} disabled={busy !== ""} onClick={() => void stop()} size="icon-sm" title={detail.state === "WAITING" ? "End this run" : "Stop this run"} type="button" variant="ghost">{busy === "stop" ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Square aria-hidden="true" />}</Button>}
          <a aria-label="Export as JSON" className={buttonVariants({ size: "icon-sm", variant: "ghost" })} download href={`/api/executions/${encodeURIComponent(id)}/export`} title="Export as JSON"><Download aria-hidden="true" /></a>
          <Button aria-label="Delete execution" onClick={() => void remove()} size="icon-sm" title="Delete execution" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>
          <Button aria-label="Close detail" onClick={onClose} size="icon-sm" type="button" variant="ghost"><X aria-hidden="true" /></Button>
        </div>
      </div>
      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {!detail && !error && <LoaderCircle aria-label="Loading execution" className="mx-auto size-5 animate-spin text-primary" />}
      {detail && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
            <dt className="text-muted-foreground">State</dt><dd><StateBadge state={detail.state} /></dd>
            <dt className="text-muted-foreground">Flow</dt><dd className="truncate"><Link className="text-primary hover:underline" href={`/?flowId=${encodeURIComponent(detail.agentflowId)}`}>{flowName(detail.agentflowId)}</Link></dd>
            <dt className="text-muted-foreground">Started</dt><dd>{formatDate(detail.createdDate)}</dd>
            <dt className="text-muted-foreground">Duration</dt><dd>{duration(detail.createdDate, detail.updatedDate)}</dd>
            <dt className="text-muted-foreground">Source</dt><dd>{detail.chatType === "EXTERNAL" ? "API, widget or MCP" : detail.chatType === "INTERNAL" ? "Test chat" : "—"}</dd>
            <dt className="text-muted-foreground">Session</dt><dd className="truncate font-mono" title={detail.sessionId}>{detail.sessionId}</dd>
            <dt className="text-muted-foreground">Chat</dt><dd className="truncate font-mono" title={detail.chatId}>{detail.chatId}</dd>
          </dl>
          {detail.question && <Block title="MESSAGE"><p className="text-xs whitespace-pre-wrap">{detail.question}</p></Block>}
          {detail.state === "WAITING" && detail.action && (
            <div className="rounded-md border border-pink-500/25 bg-pink-500/5 p-3 text-xs">
              <strong className="font-semibold">Paused for human input</strong>
              <p className="mt-1 whitespace-pre-wrap">{detail.action.message}</p>
              {detail.action.id ? <div className="mt-3 grid gap-2">
                {detail.action.feedback !== false && <Textarea aria-label="Optional feedback" className="min-h-14 bg-background text-xs" maxLength={4000} onChange={(event) => setNote(event.target.value)} placeholder="Optional feedback for the next step" value={note} />}
                <div className="flex flex-wrap gap-2">
                  {(detail.action.buttons?.length ? detail.action.buttons : [{ type: "proceed" as const, label: "Proceed" }, { type: "reject" as const, label: "Reject" }]).map((button) => (
                    <Button disabled={busy !== ""} key={button.type} onClick={() => void answer(button.type)} size="sm" type="button" variant={button.type === "proceed" ? "default" : "outline"}>
                      {busy === button.type && <LoaderCircle aria-hidden="true" className="animate-spin" />} {button.label}
                    </Button>
                  ))}
                </div>
              </div> : <p className="mt-2 text-muted-foreground">Resume it from the chat, or send <code className="font-mono">humanInput</code> with chatId <code className="font-mono">{detail.chatId}</code> to the prediction API.</p>}
            </div>
          )}
          <Block title={`STEPS (${detail.executionData.length})`}>
            {tree.top.length === 0 ? <p className="text-xs text-muted-foreground">No steps were recorded.</p> : (
              <ol className="grid gap-1.5">
                {tree.top.map((step, index) => <StepCard key={`${step.nodeId}-${index}`} nested={tree.children.get(step.nodeId)} step={step} />)}
              </ol>
            )}
          </Block>
        </>
      )}
    </section>
  );
}

export function ExecutionsManager() {
  const [flows, setFlows] = useState<{ id: string; name: string }[]>([]);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [executions, setExecutions] = useState<Summary[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Open from a link such as /workspace/executions?id=... or ?flowId=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    const flowId = params.get("flowId") ?? "";
    if (id) setOpenId(id);
    if (flowId) { setFilters((current) => ({ ...current, flowId })); setApplied((current) => ({ ...current, flowId })); }
    void requestJson("/api/flows").then((result) => setFlows(result.flows ?? [])).catch(() => undefined);
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (applied.flowId) params.set("flowId", applied.flowId);
      if (applied.state) params.set("state", applied.state);
      if (applied.sessionId.trim()) params.set("sessionId", applied.sessionId.trim());
      if (applied.from) params.set("from", new Date(applied.from).toISOString());
      if (applied.to) params.set("to", new Date(applied.to).toISOString());
      const result = await requestJson(`/api/executions?${params}`);
      setExecutions(result.executions);
      setTotal(result.total);
      setSelected((current) => new Set([...current].filter((id) => result.executions.some((item: Summary) => item.id === id))));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load executions.");
    } finally {
      setLoading(false);
    }
  }, [applied, page]);

  useEffect(() => { void load(); }, [load]);

  // While a listed run is still going, the list reloads quietly so its state and step count stay current.
  const anyLive = executions.some((item) => item.state === "INPROGRESS");
  useEffect(() => {
    if (!anyLive) return;
    const timer = window.setInterval(() => void load(true), LIVE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [anyLive, load]);
  const reloadQuietly = useCallback(() => void load(true), [load]);

  const flowName = useCallback((flowId: string) => flows.find((flow) => flow.id === flowId)?.name ?? "Deleted flow", [flows]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allSelected = executions.length > 0 && executions.every((item) => selected.has(item.id));

  const apply = () => { setPage(1); setApplied(filters); };
  const reset = () => { setFilters(EMPTY_FILTERS); setApplied(EMPTY_FILTERS); setPage(1); };

  const bulkDelete = async () => {
    if (!selected.size || !window.confirm(`Delete ${selected.size} execution${selected.size === 1 ? "" : "s"}? This cannot be undone.`)) return;
    try {
      const result = await requestJson("/api/executions", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [...selected] }) });
      if (openId && selected.has(openId)) setOpenId(null);
      setSelected(new Set());
      setNotice(`${result.deleted} execution${result.deleted === 1 ? "" : "s"} deleted.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the executions.");
    }
  };

  return (
    <main className="mx-auto grid max-w-7xl gap-5 px-4 py-6 text-foreground sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft className="size-4" /> Back to builder</Link>
        <ThemeToggle />
      </div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Executions</h1>
        <p className="mt-1 text-sm text-muted-foreground">Every run of your flows, from the test chat, the API, the widget and MCP. Open one to see each step&apos;s input, output, state, tool calls, sources and timing.</p>
      </div>

      <form className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_1fr_1fr_auto]" onSubmit={(event) => { event.preventDefault(); apply(); }}>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-flow">Flow</Label>
          <Select onValueChange={(value) => setFilters((current) => ({ ...current, flowId: value === "__all" ? "" : String(value ?? "") }))} value={filters.flowId || "__all"}>
            <SelectTrigger className="w-full" id="filter-flow"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="__all">All flows</SelectItem>{flows.map((flow) => <SelectItem key={flow.id} value={flow.id}>{flow.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-state">State</Label>
          <Select onValueChange={(value) => setFilters((current) => ({ ...current, state: value === "__all" ? "" : String(value ?? "") }))} value={filters.state || "__all"}>
            <SelectTrigger className="w-full" id="filter-state"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="__all">Any state</SelectItem>{STATES.map((state) => <SelectItem key={state} value={state}>{STATE_LABELS[state]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-session">Session ID</Label>
          <Input id="filter-session" maxLength={160} onChange={(event) => setFilters((current) => ({ ...current, sessionId: event.target.value }))} placeholder="Exact session ID" value={filters.sessionId} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-from">From</Label>
          <Input id="filter-from" onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} type="datetime-local" value={filters.from} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-to">To</Label>
          <Input id="filter-to" onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} type="datetime-local" value={filters.to} />
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit">Apply</Button>
          <Button onClick={reset} type="button" variant="ghost">Reset</Button>
        </div>
      </form>

      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}

      <div className={cn("grid gap-5", openId && "lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]")}>
        <section aria-label="Execution list" className="min-w-0 rounded-xl border bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <span className="text-sm font-medium">{total} execution{total === 1 ? "" : "s"}</span>
            <div className="flex-1" />
            <Button disabled={!selected.size} onClick={() => void bulkDelete()} size="sm" type="button" variant="destructive"><Trash2 aria-hidden="true" /> Delete selected{selected.size ? ` (${selected.size})` : ""}</Button>
            <Button aria-label="Refresh" onClick={() => void load()} size="icon-sm" title="Refresh" type="button" variant="ghost"><RefreshCw aria-hidden="true" className={cn(loading && "animate-spin")} /></Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b text-[10px] tracking-[0.1em] text-muted-foreground">
                <tr>
                  <th className="w-10 px-4 py-2"><input aria-label="Select all on this page" checked={allSelected} onChange={(event) => setSelected(event.target.checked ? new Set(executions.map((item) => item.id)) : new Set())} type="checkbox" /></th>
                  <th className="px-2 py-2 font-semibold">STATE</th>
                  <th className="px-2 py-2 font-semibold">FLOW</th>
                  <th className="px-2 py-2 font-semibold">MESSAGE</th>
                  <th className="px-2 py-2 font-semibold">STEPS</th>
                  <th className="px-2 py-2 font-semibold">STARTED</th>
                  <th className="px-2 py-2 font-semibold">TIME</th>
                </tr>
              </thead>
              <tbody>
                {executions.map((item) => (
                  <tr className={cn("cursor-pointer border-b last:border-b-0 hover:bg-muted/50", openId === item.id && "bg-primary/5")} key={item.id} onClick={() => setOpenId(item.id)}>
                    <td className="px-4 py-2.5" onClick={(event) => event.stopPropagation()}>
                      <input aria-label={`Select execution ${item.id.slice(0, 8)}`} checked={selected.has(item.id)} onChange={(event) => setSelected((current) => { const next = new Set(current); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; })} type="checkbox" />
                    </td>
                    <td className="px-2 py-2.5"><StateBadge state={item.state} /></td>
                    <td className="max-w-40 truncate px-2 py-2.5 font-medium">{flowName(item.agentflowId)}</td>
                    <td className="max-w-64 truncate px-2 py-2.5 text-muted-foreground" title={item.question}>{item.question || "—"}</td>
                    <td className="px-2 py-2.5 tabular-nums">{item.stepCount}</td>
                    <td className="px-2 py-2.5 whitespace-nowrap text-muted-foreground">{formatDate(item.createdDate)}</td>
                    <td className="px-2 py-2.5 font-mono whitespace-nowrap tabular-nums">{duration(item.createdDate, item.updatedDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && executions.length === 0 && <p className="px-4 py-10 text-center text-sm text-muted-foreground">No executions match these filters. Runs appear here after you send a message in the test chat or call the API.</p>}
          </div>
          <div className="flex items-center justify-end gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
            Page {page} of {pages}
            <Button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} size="icon-sm" type="button" variant="ghost"><ChevronLeft aria-hidden="true" /></Button>
            <Button aria-label="Next page" disabled={page >= pages} onClick={() => setPage((value) => value + 1)} size="icon-sm" type="button" variant="ghost"><ChevronRight aria-hidden="true" /></Button>
          </div>
        </section>
        {openId && <ExecutionDetail flowName={flowName} id={openId} onClose={() => setOpenId(null)} onChanged={reloadQuietly} onDeleted={() => { setOpenId(null); setNotice("Execution deleted."); void load(); }} />}
      </div>
    </main>
  );
}
