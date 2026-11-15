"use client";

import { ArrowLeft, Ban, Check, CircleAlert, ExternalLink, FlaskConical, LoaderCircle, Play, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { EvaluationDatasets, type DatasetSummary } from "@/components/evaluation-datasets";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { MODEL_CATALOG, MODEL_PROVIDERS, type ModelProvider } from "@/lib/agentflow/credential-types";
import { compareRuns, EVALUATOR_HELP, EVALUATOR_LABELS, EVALUATOR_TYPES, type EvaluatorConfig, type EvaluatorType, type RowResult, type RunSummary } from "@/lib/agentflow/evaluations";
import { cn } from "@/lib/utils";

type RunStatus = "queued" | "running" | "done" | "failed" | "cancelled";
type Run = { id: string; name: string; flowId: string; flowName: string; datasetId: string; datasetName: string; evaluators: EvaluatorConfig[]; status: RunStatus; error?: string; summary: RunSummary; createdAt: string; finishedAt?: string };
type FlowOption = { id: string; name: string };
type Credential = { id: string; name: string; provider: string };

const STATUS_LABELS: Record<RunStatus, string> = { queued: "Queued", running: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled" };
const active = (status: RunStatus) => status === "queued" || status === "running";
const percent = (value: number) => `${Math.round(value * 100)}%`;
const seconds = (ms: number) => (ms >= 10_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1)} s`);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.details?.[0]?.message || body.message || body.error || "The request failed"), { status: response.status });
  return body;
}

type EvaluatorDraft = { on: boolean; ignoreCase: boolean; pattern: string; provider: ModelProvider; model: string; credentialId: string; criteria: string };
const initialEvaluators = (): Record<EvaluatorType, EvaluatorDraft> => Object.fromEntries(EVALUATOR_TYPES.map((type) => [type, {
  on: type === "contains", ignoreCase: type !== "regex", pattern: "", provider: "openai" as ModelProvider, model: "", credentialId: "", criteria: "The answer is correct, complete and agrees with the reference answer when there is one.",
}])) as Record<EvaluatorType, EvaluatorDraft>;

function toConfig(type: EvaluatorType, draft: EvaluatorDraft): EvaluatorConfig {
  switch (type) {
    case "exactMatch": case "contains": return { type, ignoreCase: draft.ignoreCase };
    case "regex": return { type, pattern: draft.pattern, ignoreCase: draft.ignoreCase };
    case "json": return { type };
    case "llmJudge": return { type, provider: draft.provider, model: draft.model, credentialId: draft.credentialId, criteria: draft.criteria };
  }
}

function StatusBadge({ status }: { status: RunStatus }) {
  return <Badge className={cn(status === "failed" && "border-destructive/40 text-destructive")} variant={status === "done" ? "default" : "outline"}>{active(status) && <LoaderCircle aria-hidden="true" className="size-3 animate-spin" />}{STATUS_LABELS[status]}</Badge>;
}

/** Evaluations (Phase 5): run a flow over a dataset, score the answers, and compare runs. */
export function EvaluationsManager() {
  const router = useRouter();
  const [tab, setTab] = useState<"runs" | "datasets">("runs");
  const [signedOut, setSignedOut] = useState(false);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [serverModelKeys, setServerModelKeys] = useState(false);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [flows, setFlows] = useState<FlowOption[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");

  const canWrite = permissions.includes("flows:write");
  const canRun = permissions.includes("flows:run");

  const loadRuns = useCallback(async () => {
    const { runs: list } = await requestJson("/api/evaluations/runs", { cache: "no-store" });
    setRuns(list);
  }, []);

  useEffect(() => {
    void requestJson("/api/auth/me", { cache: "no-store" }).then((me) => { setPermissions(me.permissions ?? []); setServerModelKeys(Boolean(me.serverModelKeys)); }).catch((cause) => { if (cause.status === 401) setSignedOut(true); });
    void requestJson("/api/flows", { cache: "no-store" }).then(({ flows: list }) => setFlows(list.map((flow: FlowOption) => ({ id: flow.id, name: flow.name })))).catch(() => undefined);
    void requestJson("/api/credentials", { cache: "no-store" }).then(({ credentials: list }) => setCredentials(list)).catch(() => undefined);
    void requestJson("/api/evaluations/datasets", { cache: "no-store" }).then(({ datasets: list }) => setDatasets(list)).catch(() => undefined);
    void loadRuns().catch((cause) => { if (cause.status === 401) setSignedOut(true); else setError(cause.message); });
  }, [loadRuns]);

  // While a run is going, poll; each poll also keeps the server's worker going.
  const anyActive = runs?.some((run) => active(run.status)) ?? false;
  useEffect(() => {
    if (!anyActive) return;
    const timer = setInterval(() => { void loadRuns().catch(() => undefined); }, 3000);
    return () => clearInterval(timer);
  }, [anyActive, loadRuns]);

  const onDatasetsChanged = useCallback((list: DatasetSummary[]) => setDatasets(list), []);

  return (
    <main className="h-dvh overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-5 px-4 py-5 sm:px-8">
        <header className="flex items-center justify-between gap-4 border-b pb-5">
          <div className="flex items-center gap-3">
            <button aria-label="Back to Agentflow" className="grid size-9 place-items-center rounded-lg hover:bg-accent" onClick={() => router.push("/")} type="button"><ArrowLeft aria-hidden="true" className="size-4" /></button>
            <div>
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">WORKSPACE</p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight">Evaluations</h1>
            </div>
          </div>
          <ThemeToggle />
        </header>

        {signedOut ? (
          <section className="rounded-xl border border-dashed p-10 text-center">
            <h2 className="font-semibold">Sign in to run evaluations</h2>
            <Link className="mt-3 inline-block text-sm text-primary underline" href="/">Go to sign in</Link>
          </section>
        ) : (
          <Tabs onValueChange={(value) => setTab(value as "runs" | "datasets")} value={tab}>
            <TabsList>
              <TabsTrigger value="runs">Runs</TabsTrigger>
              <TabsTrigger value="datasets">Datasets</TabsTrigger>
            </TabsList>
            <TabsContent className="mt-4 grid gap-4" value="runs">
              {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive" role="alert">{error}</p>}
              {canRun && <NewRunForm credentials={credentials} serverModelKeys={serverModelKeys} datasets={datasets} flows={flows} onCreated={(run) => { setRuns((current) => [run, ...(current ?? [])]); setSelected(run.id); }} onNeedDataset={() => setTab("datasets")} />}
              <RunList onSelect={setSelected} runs={runs} selected={selected} />
              {selected && runs?.some((run) => run.id === selected) && <RunDetail canRun={canRun} canWrite={canWrite} key={selected} onChanged={() => void loadRuns()} onDeleted={() => { setSelected(null); void loadRuns(); }} runId={selected} runs={runs ?? []} />}
            </TabsContent>
            <TabsContent className="mt-4" value="datasets">
              <EvaluationDatasets canWrite={canWrite} onChanged={onDatasetsChanged} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </main>
  );
}

function NewRunForm({ flows, datasets, credentials, serverModelKeys, onCreated, onNeedDataset }: { flows: FlowOption[]; datasets: DatasetSummary[]; credentials: Credential[]; serverModelKeys: boolean; onCreated: (run: Run) => void; onNeedDataset: () => void }) {
  const [flowId, setFlowId] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const [name, setName] = useState("");
  const [evaluators, setEvaluators] = useState(initialEvaluators);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (type: EvaluatorType, change: Partial<EvaluatorDraft>) => setEvaluators((current) => ({ ...current, [type]: { ...current[type], ...change } }));
  const judge = evaluators.llmJudge;
  const judgeKeys = credentials.filter((item) => item.provider === judge.provider);
  const chosen = EVALUATOR_TYPES.filter((type) => evaluators[type].on);
  const dataset = datasets.find((item) => item.id === datasetId);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    void requestJson("/api/evaluations/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ flowId, datasetId, name, evaluators: chosen.map((type) => toConfig(type, evaluators[type])) }) })
      .then(({ run }) => { onCreated(run); setName(""); })
      .catch((cause) => setError(cause.message))
      .finally(() => setBusy(false));
  };

  if (!datasets.length) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><FlaskConical aria-hidden="true" className="size-4 text-primary" />Make a dataset of questions and expected answers first, then run a flow over it here.</p>
        <Button onClick={onNeedDataset} type="button" variant="outline">Open Datasets</Button>
      </section>
    );
  }

  return (
    <form aria-labelledby="new-run-title" className="grid gap-3 rounded-xl border p-4" onSubmit={submit}>
      <h2 className="font-semibold" id="new-run-title">New run</h2>
      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive" role="alert">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1">
          <Label htmlFor="run-flow">Flow</Label>
          <Select onValueChange={(value) => setFlowId(String(value ?? ""))} value={flowId}>
            <SelectTrigger className="w-full" id="run-flow"><SelectValue placeholder="Choose a flow">{(id: string) => flows.find((flow) => flow.id === id)?.name ?? "Choose a flow"}</SelectValue></SelectTrigger>
            <SelectContent>{flows.map((flow) => <SelectItem key={flow.id} value={flow.id}>{flow.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="run-dataset">Dataset</Label>
          <Select onValueChange={(value) => setDatasetId(String(value ?? ""))} value={datasetId}>
            <SelectTrigger className="w-full" id="run-dataset"><SelectValue placeholder="Choose a dataset">{(id: string) => datasets.find((item) => item.id === id)?.name ?? "Choose a dataset"}</SelectValue></SelectTrigger>
            <SelectContent>{datasets.map((item) => <SelectItem key={item.id} value={item.id}>{item.name} ({item.rowCount})</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid gap-1"><Label htmlFor="run-name">Name (optional)</Label><Input id="run-name" maxLength={100} onChange={(event) => setName(event.target.value)} placeholder="Flow on dataset" value={name} /></div>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Evaluators</legend>
        <div className="grid gap-2 md:grid-cols-2">
          {EVALUATOR_TYPES.map((type) => {
            const draft = evaluators[type];
            return (
              <div className={cn("grid gap-2 rounded-lg border p-3", draft.on && "border-primary/40 bg-primary/5", type === "llmJudge" && draft.on && "md:col-span-2")} key={type}>
                <label className="flex items-start gap-2 text-sm">
                  <input checked={draft.on} className="mt-0.5" onChange={(event) => set(type, { on: event.target.checked })} type="checkbox" />
                  <span className="grid gap-0.5"><span className="font-medium">{EVALUATOR_LABELS[type]}</span><span className="text-xs text-muted-foreground">{EVALUATOR_HELP[type]}</span></span>
                </label>
                {draft.on && type === "regex" && <Input aria-label="Pattern" className="font-mono text-xs" maxLength={200} onChange={(event) => set(type, { pattern: event.target.value })} placeholder="^Order #\d+" value={draft.pattern} />}
                {draft.on && (type === "exactMatch" || type === "contains" || type === "regex") && <label className="flex items-center gap-2 text-xs"><input checked={draft.ignoreCase} onChange={(event) => set(type, { ignoreCase: event.target.checked })} type="checkbox" />Ignore upper and lower case</label>}
                {draft.on && type === "llmJudge" && <div className="grid gap-2 sm:grid-cols-3">
                  <div className="grid gap-1">
                    <Label htmlFor="judge-provider">Provider</Label>
                    <Select onValueChange={(value) => set(type, { provider: value as ModelProvider, credentialId: "", model: "" })} value={draft.provider}>
                      <SelectTrigger className="w-full" id="judge-provider"><SelectValue>{(value: string) => MODEL_PROVIDERS.find((item) => item.id === value)?.label ?? value}</SelectValue></SelectTrigger>
                      <SelectContent>{MODEL_PROVIDERS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="judge-model">Model</Label>
                    <Input id="judge-model" list="judge-models" maxLength={100} onChange={(event) => set(type, { model: event.target.value })} placeholder={MODEL_CATALOG[draft.provider][0]?.value} value={draft.model} />
                    <datalist id="judge-models">{MODEL_CATALOG[draft.provider].map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</datalist>
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="judge-credential">Key</Label>
                    <Select onValueChange={(value) => set(type, { credentialId: value === "__none" ? "" : String(value ?? "") })} value={draft.credentialId || "__none"}>
                      <SelectTrigger className="w-full" id="judge-credential"><SelectValue>{(id: string) => judgeKeys.find((item) => item.id === id)?.name ?? (serverModelKeys ? "Server default" : "Choose a key")}</SelectValue></SelectTrigger>
                      <SelectContent>{serverModelKeys && <SelectItem value="__none">Server default</SelectItem>}{judgeKeys.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1 sm:col-span-3"><Label htmlFor="judge-criteria">Criteria</Label><Textarea className="min-h-16 text-sm" id="judge-criteria" maxLength={2000} onChange={(event) => set(type, { criteria: event.target.value })} value={draft.criteria} /></div>
                  <p className="text-xs text-muted-foreground sm:col-span-3">{!serverModelKeys && !judgeKeys.length ? <>Add your own {MODEL_PROVIDERS.find((item) => item.id === draft.provider)?.label} key in <a className="text-primary underline" href="/workspace/resources">Credentials</a> first.</> : "One extra model call per row, with this key."}</p>
                </div>}
              </div>
            );
          })}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3">
        <p className="mr-auto text-xs text-muted-foreground">{dataset ? `Runs the flow ${dataset.rowCount} time${dataset.rowCount === 1 ? "" : "s"}: each row counts as a message on your plan, and the run as one evaluation run.` : "Each row counts as a message on your plan."}</p>
        <Button disabled={busy || !flowId || !datasetId || !chosen.length || (evaluators.regex.on && !evaluators.regex.pattern.trim()) || (judge.on && (!judge.criteria.trim() || (!serverModelKeys && !judge.credentialId)))} type="submit">{busy ? <LoaderCircle className="animate-spin" /> : <Play aria-hidden="true" />}Start run</Button>
      </div>
    </form>
  );
}

function RunList({ runs, selected, onSelect }: { runs: Run[] | null; selected: string | null; onSelect: (id: string) => void }) {
  if (runs === null) return <LoaderCircle aria-label="Loading runs" className="mx-auto size-5 animate-spin text-muted-foreground" />;
  if (!runs.length) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No runs yet.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[680px] text-sm">
        <caption className="sr-only">Evaluation runs</caption>
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr><th className="px-3 py-2 font-medium" scope="col">Run</th><th className="px-3 py-2 font-medium" scope="col">Status</th><th className="px-3 py-2 font-medium" scope="col">Rows</th><th className="px-3 py-2 font-medium" scope="col">Passed</th><th className="px-3 py-2 font-medium" scope="col">Started</th></tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr className={cn("border-t", selected === run.id && "bg-primary/5")} key={run.id}>
              <td className="max-w-[300px] px-3 py-2"><button className="block max-w-full truncate text-left font-medium hover:text-primary" onClick={() => onSelect(run.id)} type="button">{run.name}</button><span className="block truncate text-xs text-muted-foreground">{run.flowName} · {run.datasetName}</span></td>
              <td className="px-3 py-2"><StatusBadge status={run.status} /></td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">{run.summary.completed} / {run.summary.total}</td>
              <td className="px-3 py-2 tabular-nums">{run.summary.completed ? percent(run.summary.passRate) : "–"}</td>
              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{dateFormat.format(new Date(run.createdAt))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScoreMark({ passed, reason, label }: { passed: boolean; reason?: string; label: string }) {
  return <span className={cn("inline-flex size-5 items-center justify-center rounded-full", passed ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-destructive/10 text-destructive")} title={reason ? `${label}: ${reason}` : label}>{passed ? <Check aria-label={`${label}: passed`} className="size-3" /> : <X aria-label={`${label}: failed${reason ? `, ${reason}` : ""}`} className="size-3" />}</span>;
}

type Filter = "all" | "failed" | "changed";

function RunDetail({ runId, runs, canRun, canWrite, onChanged, onDeleted }: { runId: string; runs: Run[]; canRun: boolean; canWrite: boolean; onChanged: () => void; onDeleted: () => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [results, setResults] = useState<RowResult[]>([]);
  const [compareId, setCompareId] = useState("");
  const [other, setOther] = useState<RowResult[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const body = await requestJson(`/api/evaluations/runs/${encodeURIComponent(runId)}`, { cache: "no-store" });
    setRun(body.run); setResults(body.results);
    return body.run as Run;
  }, [runId]);

  useEffect(() => { void load().catch((cause) => setError(cause.message)); }, [load]);
  useEffect(() => {
    if (!run || !active(run.status)) return;
    const timer = setInterval(() => { void load().then((next) => { if (!active(next.status)) onChanged(); }).catch(() => undefined); }, 2500);
    return () => clearInterval(timer);
  }, [run, load, onChanged]);

  // The list can lag behind the run shown here (a short run finishes before the list's next poll): refresh it.
  const listedStatus = runs.find((item) => item.id === runId)?.status;
  useEffect(() => {
    if (run && listedStatus && listedStatus !== run.status && !active(run.status)) onChanged();
  }, [run, listedStatus, onChanged]);

  useEffect(() => {
    if (!compareId) { setOther(null); return; }
    void requestJson(`/api/evaluations/runs/${encodeURIComponent(compareId)}`, { cache: "no-store" }).then((body) => setOther(body.results)).catch((cause) => setError(cause.message));
  }, [compareId]);

  const comparison = useMemo(() => other ? compareRuns(other, results) : null, [other, results]);
  const candidates = runs.filter((item) => item.id !== runId && !active(item.status));
  const sameDataset = candidates.filter((item) => item.datasetId === run?.datasetId);
  const otherName = candidates.find((item) => item.id === compareId)?.name;

  if (!run) return error ? <p className="text-sm text-destructive" role="alert">{error}</p> : <LoaderCircle aria-label="Loading run" className="mx-auto size-5 animate-spin text-muted-foreground" />;
  const summary = run.summary;
  const changeOf = new Map(comparison?.rows.map((row) => [row.rowId, row]) ?? []);
  const shown = results.filter((row) => filter === "all" || (filter === "failed" ? !row.passed && row.status !== "pending" : ["fixed", "broke"].includes(changeOf.get(row.rowId)?.change ?? "")));

  const act = (work: () => Promise<void>) => { setBusy(true); setError(""); void work().catch((cause) => setError(cause.message)).finally(() => setBusy(false)); };

  return (
    <section aria-labelledby="run-title" className="grid min-w-0 gap-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 gap-0.5">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold" id="run-title"><span className="truncate">{run.name}</span><StatusBadge status={run.status} /></h2>
          <p className="text-xs text-muted-foreground">{run.flowName} on {run.datasetName} · started {dateFormat.format(new Date(run.createdAt))}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRun && active(run.status) && <Button disabled={busy} onClick={() => act(async () => { await requestJson(`/api/evaluations/runs/${encodeURIComponent(runId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) }); await load(); onChanged(); })} size="sm" type="button" variant="outline"><Ban aria-hidden="true" />Stop</Button>}
          {canWrite && !active(run.status) && <Button disabled={busy} onClick={() => { if (window.confirm(`Delete the run "${run.name}" and its results?`)) act(async () => { await requestJson(`/api/evaluations/runs/${encodeURIComponent(runId)}`, { method: "DELETE" }); onDeleted(); }); }} size="sm" type="button" variant="ghost"><Trash2 aria-hidden="true" />Delete</Button>}
        </div>
      </div>
      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive" role="alert">{error}</p>}
      {run.error && <p className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{run.error}</p>}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border p-3"><dt className="text-xs text-muted-foreground">Passed every check</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{summary.completed ? percent(summary.passRate) : "–"}</dd><dd className="text-xs text-muted-foreground">{summary.passed} of {summary.completed} scored{summary.completed < summary.total ? `, ${summary.total - summary.completed} to go` : ""}</dd></div>
        {summary.byEvaluator.map((item) => <div className="rounded-lg border p-3" key={item.type}><dt className="text-xs text-muted-foreground">{EVALUATOR_LABELS[item.type]}</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{item.total ? percent(item.passRate) : "–"}</dd><dd className="text-xs text-muted-foreground">{item.passed} of {item.total}</dd></div>)}
        <div className="rounded-lg border p-3"><dt className="text-xs text-muted-foreground">Time per row</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{summary.averageMs ? seconds(summary.averageMs) : "–"}</dd><dd className="text-xs text-muted-foreground">median {seconds(summary.medianMs)}, slowest {seconds(summary.maxMs)}</dd></div>
        {summary.errors > 0 && <div className="rounded-lg border border-destructive/30 p-3"><dt className="text-xs text-muted-foreground">Rows that failed to run</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-destructive">{summary.errors}</dd></div>}
      </dl>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-56 gap-1">
          <Label htmlFor="compare-run">Compare with an earlier run</Label>
          <Select onValueChange={(value) => { setCompareId(value === "__none" ? "" : String(value ?? "")); if (value === "__none" && filter === "changed") setFilter("all"); }} value={compareId || "__none"}>
            <SelectTrigger className="w-full" id="compare-run"><SelectValue>{(id: string) => candidates.find((item) => item.id === id)?.name ?? "No comparison"}</SelectValue></SelectTrigger>
            <SelectContent><SelectItem value="__none">No comparison</SelectItem>{(sameDataset.length ? sameDataset : candidates).map((item) => <SelectItem key={item.id} value={item.id}>{item.name} · {item.summary.completed ? percent(item.summary.passRate) : "–"}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div aria-label="Show rows" className="flex rounded-lg border p-0.5" role="group">
          {(["all", "failed", ...(comparison ? ["changed"] : [])] as Filter[]).map((item) => <Button aria-pressed={filter === item} className={cn(filter === item && "bg-accent")} key={item} onClick={() => setFilter(item)} size="sm" type="button" variant="ghost">{item === "all" ? "All rows" : item === "failed" ? "Failed" : "Changed"}</Button>)}
        </div>
        {comparison && <p className="text-sm text-muted-foreground" role="status">Against &ldquo;{otherName}&rdquo;: <span className="text-emerald-700 dark:text-emerald-300">{comparison.fixed} now pass</span>, <span className="text-destructive">{comparison.broke} now fail</span>.</p>}
      </div>
      {comparison && run.datasetId !== candidates.find((item) => item.id === compareId)?.datasetId && <p className="text-xs text-muted-foreground">These runs used different datasets, so rows only line up where they share a row.</p>}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[820px] text-sm">
          <caption className="sr-only">Results per row</caption>
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-10 px-3 py-2 font-medium" scope="col">#</th>
              <th className="px-3 py-2 font-medium" scope="col">Input</th>
              <th className="px-3 py-2 font-medium" scope="col">Expected</th>
              <th className="px-3 py-2 font-medium" scope="col">Answer</th>
              <th className="px-3 py-2 font-medium" scope="col">Checks</th>
              {comparison && <th className="px-3 py-2 font-medium" scope="col">Before</th>}
              <th className="px-3 py-2 font-medium" scope="col">Time</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const change = changeOf.get(row.rowId);
              return (
                <tr className="border-t align-top" key={row.rowId}>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.index + 1}</td>
                  <td className="max-w-[220px] px-3 py-2"><p className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]" title={row.input}>{row.input}</p></td>
                  <td className="max-w-[200px] px-3 py-2 text-muted-foreground"><p className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]" title={row.expected}>{row.expected || "–"}</p></td>
                  <td className="max-w-[260px] px-3 py-2">
                    {row.status === "pending" ? <span className="text-muted-foreground">Waiting…</span>
                      : row.status === "error" ? <p className="text-destructive [overflow-wrap:anywhere]">{row.error}</p>
                      : <p className="line-clamp-5 whitespace-pre-wrap [overflow-wrap:anywhere]" title={row.output}>{row.output}</p>}
                    {row.executionId && <Link className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline" href={`/workspace/executions?id=${encodeURIComponent(row.executionId)}`} target="_blank">Steps <ExternalLink aria-hidden="true" className="size-3" /></Link>}
                  </td>
                  <td className="px-3 py-2"><div className="flex flex-wrap gap-1">{row.scores.map((score) => <ScoreMark key={score.type} label={EVALUATOR_LABELS[score.type]} passed={score.passed} reason={score.reason} />)}</div>{row.scores.find((score) => !score.passed && score.reason) && <p className="mt-1 max-w-[180px] text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.scores.find((score) => !score.passed && score.reason)?.reason}</p>}</td>
                  {comparison && <td className="px-3 py-2">{change?.a ? <span className="flex items-center gap-1.5"><ScoreMark label="Before" passed={change.a.passed} />{change.change === "fixed" && <Badge variant="outline">Now passes</Badge>}{change.change === "broke" && <Badge className="border-destructive/40 text-destructive" variant="outline">Now fails</Badge>}</span> : <span className="text-xs text-muted-foreground">Not in that run</span>}</td>}
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-muted-foreground">{row.elapsedMs !== undefined ? seconds(row.elapsedMs) : ""}</td>
                </tr>
              );
            })}
            {!shown.length && <tr><td className="px-3 py-6 text-center text-muted-foreground" colSpan={comparison ? 7 : 6}>{filter === "failed" ? "No failed rows." : filter === "changed" ? "No rows changed between these runs." : "No rows."}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
