"use client";

import { Download, FileUp, LoaderCircle, Plus, Save, Table2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { datasetRowsFromCsv, datasetRowsToCsv, MAX_DATASET_ROWS, MAX_ROW_TEXT } from "@/lib/agentflow/evaluations";
import { cn } from "@/lib/utils";

export type DatasetSummary = { id: string; name: string; description: string; rowCount: number; updatedAt: string };
type Row = { id?: string; key: string; input: string; expected: string };
type Draft = { id?: string; name: string; description: string; rows: Row[] };

let keys = 0;
const rowKey = () => `row-${++keys}`;
const emptyDraft = (): Draft => ({ name: "", description: "", rows: [{ key: rowKey(), input: "", expected: "" }] });

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.details?.[0]?.message || body.message || body.error || "The request failed");
  return body;
}

/** Datasets: rows of input and expected output that evaluation runs score a flow against. */
export function EvaluationDatasets({ canWrite, onChanged }: { canWrite: boolean; onChanged: (datasets: DatasetSummary[]) => void }) {
  const [datasets, setDatasets] = useState<DatasetSummary[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const { datasets: list } = await requestJson("/api/evaluations/datasets", { cache: "no-store" });
    setDatasets(list);
    onChanged(list);
    return list as DatasetSummary[];
  }, [onChanged]);

  useEffect(() => { void refresh().catch((cause) => setError(cause.message)); }, [refresh]);

  const leaveDraft = () => !dirty || window.confirm("Discard your unsaved changes to this dataset?");

  const open = (id: string) => {
    if (!leaveDraft()) return;
    setError(""); setNotice("");
    void requestJson(`/api/evaluations/datasets/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(({ dataset }) => { setDraft({ id: dataset.id, name: dataset.name, description: dataset.description, rows: dataset.rows.map((row: Row) => ({ ...row, key: rowKey() })) }); setDirty(false); })
      .catch((cause) => setError(cause.message));
  };

  const startNew = () => { if (!leaveDraft()) return; setDraft(emptyDraft()); setDirty(false); setError(""); setNotice(""); };
  const edit = (change: Partial<Draft>) => { setDraft((current) => current && { ...current, ...change }); setDirty(true); setNotice(""); };
  const editRow = (key: string, change: Partial<Row>) => draft && edit({ rows: draft.rows.map((row) => row.key === key ? { ...row, ...change } : row) });

  const save = () => {
    if (!draft) return;
    const rows = draft.rows.filter((row) => row.input.trim() || row.expected.trim());
    const missing = rows.findIndex((row) => !row.input.trim());
    if (missing >= 0) { setError(`Row ${missing + 1} has an expected output but no input`); return; }
    setBusy(true); setError("");
    const body = JSON.stringify({ name: draft.name, description: draft.description, rows: rows.map(({ id, input, expected }) => ({ ...(id ? { id } : {}), input, expected })) });
    void requestJson(draft.id ? `/api/evaluations/datasets/${encodeURIComponent(draft.id)}` : "/api/evaluations/datasets", { method: draft.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body })
      .then(async ({ dataset }) => {
        setDraft({ id: dataset.id, name: dataset.name, description: dataset.description, rows: dataset.rows.map((row: Row) => ({ ...row, key: rowKey() })) });
        setDirty(false);
        setNotice(`Saved ${dataset.rows.length} row${dataset.rows.length === 1 ? "" : "s"}.`);
        await refresh();
      })
      .catch((cause) => setError(cause.message))
      .finally(() => setBusy(false));
  };

  const remove = () => {
    if (!draft?.id || !window.confirm(`Delete the dataset "${draft.name}"? Runs made from it keep their results.`)) return;
    setBusy(true);
    void requestJson(`/api/evaluations/datasets/${encodeURIComponent(draft.id)}`, { method: "DELETE" })
      .then(async () => { setDraft(null); setDirty(false); await refresh(); })
      .catch((cause) => setError(cause.message))
      .finally(() => setBusy(false));
  };

  const importCsv = (file: File | undefined) => {
    if (!file || !draft) return;
    if (file.size > 5_000_000) { setError("The file is larger than 5 MB"); return; }
    void file.text().then((text) => {
      const { rows, skipped, truncated } = datasetRowsFromCsv(text);
      if (!rows.length) { setError("No rows found. Use a CSV with an input column, and optionally an expected column."); return; }
      const kept = draft.rows.filter((row) => row.input.trim() || row.expected.trim());
      const room = MAX_DATASET_ROWS - kept.length;
      const added = rows.slice(0, Math.max(0, room)).map((row) => ({ ...row, key: rowKey() }));
      edit({ rows: [...kept, ...added], ...(draft.name ? {} : { name: file.name.replace(/\.csv$/i, "").slice(0, 100) }) });
      setError("");
      setNotice(`Added ${added.length} row${added.length === 1 ? "" : "s"} from ${file.name}${skipped ? `; ${skipped} without an input were skipped` : ""}${truncated || added.length < rows.length ? `; a dataset holds ${MAX_DATASET_ROWS} rows, so the rest were left out` : ""}. Save to keep them.`);
    });
  };

  const exportCsv = () => {
    if (!draft) return;
    const url = URL.createObjectURL(new Blob([datasetRowsToCsv(draft.rows)], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(draft.name || "dataset").replace(/[^\w -]+/g, "").trim() || "dataset"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="grid content-start gap-2">
        {canWrite && <Button onClick={startNew} type="button" variant="outline"><Plus aria-hidden="true" />New dataset</Button>}
        {datasets === null && <LoaderCircle aria-label="Loading datasets" className="mx-auto size-4 animate-spin text-muted-foreground" />}
        {datasets?.length === 0 && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No datasets yet.{canWrite ? " Make one, or import a CSV." : ""}</p>}
        <ul className="grid gap-1">
          {datasets?.map((item) => (
            <li key={item.id}>
              <button aria-current={draft?.id === item.id} className={cn("grid w-full gap-0.5 rounded-lg border px-3 py-2 text-left hover:bg-accent", draft?.id === item.id && "border-primary bg-primary/5")} onClick={() => open(item.id)} type="button">
                <span className="truncate text-sm font-medium">{item.name}</span>
                <span className="text-xs text-muted-foreground">{item.rowCount} row{item.rowCount === 1 ? "" : "s"}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section aria-label="Dataset" className="grid min-w-0 content-start gap-3 rounded-xl border p-4">
        {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive" role="alert">{error}</p>}
        {notice && <p className="text-sm text-emerald-700 dark:text-emerald-300" role="status">{notice}</p>}
        {!draft ? (
          <div className="grid place-items-center gap-2 py-10 text-center text-sm text-muted-foreground">
            <Table2 aria-hidden="true" className="size-8" />
            <p>Choose a dataset{canWrite ? ", or make a new one" : ""}. Each row is a question for the flow and, optionally, the answer you expect.</p>
          </div>
        ) : <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1"><Label htmlFor="dataset-name">Name</Label><Input disabled={!canWrite} id="dataset-name" maxLength={100} onChange={(event) => edit({ name: event.target.value })} placeholder="Support questions" value={draft.name} /></div>
            <div className="grid gap-1"><Label htmlFor="dataset-description">Description</Label><Input disabled={!canWrite} id="dataset-description" maxLength={1000} onChange={(event) => edit({ description: event.target.value })} placeholder="What these rows check" value={draft.description} /></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Rows <span className="font-normal text-muted-foreground">({draft.rows.length} of up to {MAX_DATASET_ROWS})</span></h3>
            <div className="flex flex-wrap gap-2">
              {canWrite && <><Button onClick={() => fileInput.current?.click()} size="sm" type="button" variant="outline"><FileUp aria-hidden="true" />Import CSV</Button>
                <input accept=".csv,text/csv" aria-label="CSV file to import" className="sr-only" onChange={(event) => { importCsv(event.target.files?.[0]); event.target.value = ""; }} ref={fileInput} tabIndex={-1} type="file" /></>}
              <Button disabled={!draft.rows.some((row) => row.input.trim())} onClick={exportCsv} size="sm" type="button" variant="outline"><Download aria-hidden="true" />Export CSV</Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">CSV files need an <code className="font-mono">input</code> (or <code className="font-mono">question</code>) column and may have an <code className="font-mono">expected</code> (or <code className="font-mono">answer</code>) column. Without a header row, the first column is the input and the second the expected output. For a flow that starts with a form, write the input as JSON, such as <code className="font-mono">{"{\"company\": \"Acme\"}"}</code>.</p>
          <ol className="grid gap-2">
            {draft.rows.map((row, index) => (
              <li className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start" key={row.key}>
                <span className="pt-1.5 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                <Textarea aria-label={`Row ${index + 1} input`} className="min-h-16 text-sm" disabled={!canWrite} maxLength={MAX_ROW_TEXT} onChange={(event) => editRow(row.key, { input: event.target.value })} placeholder="Input: what is asked" value={row.input} />
                <Textarea aria-label={`Row ${index + 1} expected output`} className="min-h-16 text-sm" disabled={!canWrite} maxLength={MAX_ROW_TEXT} onChange={(event) => editRow(row.key, { expected: event.target.value })} placeholder="Expected output (optional)" value={row.expected} />
                {canWrite && <Button aria-label={`Remove row ${index + 1}`} className="justify-self-end" onClick={() => edit({ rows: draft.rows.filter((item) => item.key !== row.key) })} size="icon-sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>}
              </li>
            ))}
          </ol>
          {canWrite && <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Button disabled={draft.rows.length >= MAX_DATASET_ROWS} onClick={() => edit({ rows: [...draft.rows, { key: rowKey(), input: "", expected: "" }] })} size="sm" type="button" variant="outline"><Plus aria-hidden="true" />Add row</Button>
            <div className="flex-1" />
            {draft.id && <Button disabled={busy} onClick={remove} type="button" variant="ghost"><Trash2 aria-hidden="true" />Delete</Button>}
            <Button disabled={busy || !draft.name.trim() || (!dirty && Boolean(draft.id))} onClick={save} type="button">{busy ? <LoaderCircle className="animate-spin" /> : <Save aria-hidden="true" />}Save dataset</Button>
          </div>}
        </>}
      </section>
    </div>
  );
}
