"use client";

import { ArrowLeft, BookmarkPlus, Bot, Copy, Download, LayoutGrid, LayoutTemplate, List, LoaderCircle, MessagesSquare, Pencil, Plus, Search, Tag, Trash2, Upload, Workflow, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SaveTemplateDialog } from "@/components/save-template-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { categoryCounts, hasCategory, MAX_CATEGORIES, normalizeCategories, parseCategoryInput } from "@/lib/agentflow/flow-categories";
import { cn } from "@/lib/utils";

type FlowSummary = {
  id: string;
  name: string;
  kind?: "agentflow" | "assistant";
  description?: string;
  categories?: string[];
  updatedAt: string;
  flowData?: { nodes?: { data?: { nodeType?: string } }[] };
};

type View = "cards" | "table";

const NODE_LABELS: Record<string, string> = {
  start: "Start", agent: "Agent", llm: "LLM", condition: "Condition", conditionAgent: "Condition Agent", loop: "Loop",
  executeFlow: "Execute Flow", directReply: "Direct Reply", customFunction: "Custom Function", retriever: "Retriever",
  tool: "Tool", http: "HTTP", iteration: "Iteration", humanInput: "Human Input",
};
const VIEW_STORAGE_KEY = "agent-creator.flows.view";
const CATEGORY_STORAGE_KEY = "agent-creator.flows.category";
const MAX_NAME = 80;

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || `Request failed (${response.status})`);
  return body;
}

/** The node types a flow uses, in first-seen order, without Start and sticky notes. */
function nodeTypes(flow: FlowSummary): string[] {
  const seen: string[] = [];
  for (const node of flow.flowData?.nodes ?? []) {
    const type = node.data?.nodeType;
    if (!type || type === "start" || type === "stickyNote" || seen.includes(type)) continue;
    seen.push(type);
  }
  return seen;
}

function nodeCount(flow: FlowSummary): number {
  return (flow.flowData?.nodes ?? []).filter((node) => node.data?.nodeType !== "stickyNote").length;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function formatUpdated(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
}

function openHref(flow: FlowSummary): string {
  return flow.kind === "assistant" ? `/workspace/assistants?id=${encodeURIComponent(flow.id)}` : `/?flowId=${encodeURIComponent(flow.id)}`;
}

export function FlowsManager() {
  const router = useRouter();
  const [flows, setFlows] = useState<FlowSummary[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("cards");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [renaming, setRenaming] = useState<FlowSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleting, setDeleting] = useState<FlowSummary | null>(null);
  const [savingTemplate, setSavingTemplate] = useState<FlowSummary | null>(null);
  const [savedTemplate, setSavedTemplate] = useState("");
  const [importing, setImporting] = useState(false);
  const [category, setCategory] = useState("");
  const [tagging, setTagging] = useState<FlowSummary | null>(null);
  const [tagValue, setTagValue] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === "cards" || saved === "table") setView(saved);
      setCategory(window.localStorage.getItem(CATEGORY_STORAGE_KEY) ?? "");
    } catch { /* storage blocked: keep the default view */ }
  }, []);

  const chooseView = (next: View) => {
    setView(next);
    try { window.localStorage.setItem(VIEW_STORAGE_KEY, next); } catch { /* storage blocked */ }
  };

  const chooseCategory = (next: string) => {
    setCategory(next);
    try { window.localStorage.setItem(CATEGORY_STORAGE_KEY, next); } catch { /* storage blocked */ }
  };

  const categories = useMemo(() => categoryCounts(flows ?? []), [flows]);
  // A remembered category that no flow has any more (renamed, removed) no longer filters.
  const activeCategory = categories.some((item) => item.name.toLowerCase() === category.toLowerCase()) ? category : "";

  const refresh = useCallback(async () => {
    setLoadError("");
    const response = await fetch("/api/flows", { cache: "no-store" });
    if (response.status === 401) { setSignedOut(true); setFlows([]); return; }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || body.error || "Could not load your flows");
    setSignedOut(false);
    setFlows(body.flows);
  }, []);

  useEffect(() => { void refresh().catch((cause) => setLoadError(cause instanceof Error ? cause.message : "Could not load your flows")); }, [refresh]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!flows) return [];
    const inCategory = activeCategory ? flows.filter((flow) => hasCategory(flow, activeCategory)) : flows;
    if (!term) return inCategory;
    return inCategory.filter((flow) => flow.name.toLowerCase().includes(term) || (flow.description ?? "").toLowerCase().includes(term) || (flow.categories ?? []).some((item) => item.toLowerCase().includes(term)));
  }, [flows, query, activeCategory]);

  const act = async (id: string | null, work: () => Promise<void>) => {
    setBusyId(id); setError(""); setNotice(""); setSavedTemplate("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Something went wrong"); } finally { setBusyId(null); }
  };

  const duplicate = (flow: FlowSummary) => void act(flow.id, async () => {
    const { flow: copy } = await requestJson(`/api/flows/${encodeURIComponent(flow.id)}/duplicate`, { method: "POST" });
    await refresh();
    setNotice(`Made "${copy.name}". It starts private, with no API key.`);
  });

  const exportFlow = (flow: FlowSummary) => void act(flow.id, async () => {
    const response = await fetch(`/api/flows/${encodeURIComponent(flow.id)}/export`, { cache: "no-store" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.message || body.error || "Could not export this flow");
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "flow.json";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    setNotice(`Exported "${flow.name}". Credentials were left out; whoever imports it picks their own.`);
  });

  const startRename = (flow: FlowSummary) => { setRenaming(flow); setRenameValue(flow.name); setError(""); };
  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    const flow = renaming;
    if (!flow) return;
    const name = renameValue.trim();
    if (!name || name === flow.name) { setRenaming(null); return; }
    void act(flow.id, async () => {
      await requestJson(`/api/flows/${encodeURIComponent(flow.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      setRenaming(null);
      await refresh();
    });
  };

  const startTagging = (flow: FlowSummary) => { setTagging(flow); setTagValue((flow.categories ?? []).join(", ")); setError(""); };
  const tagDraft = parseCategoryInput(tagValue);
  const addSuggestion = (label: string) => setTagValue(normalizeCategories([...tagDraft, label]).join(", "));
  const submitTags = (event: FormEvent) => {
    event.preventDefault();
    const flow = tagging;
    if (!flow) return;
    void act(flow.id, async () => {
      await requestJson(`/api/flows/${encodeURIComponent(flow.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categories: tagDraft }) });
      setTagging(null);
      await refresh();
    });
  };

  const confirmDelete = () => {
    const flow = deleting;
    if (!flow) return;
    void act(flow.id, async () => {
      await requestJson(`/api/flows/${encodeURIComponent(flow.id)}`, { method: "DELETE" });
      setDeleting(null);
      await refresh();
      setNotice(`Deleted "${flow.name}".`);
    });
  };

  const importFile = (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    void act(null, async () => {
      try {
        if (file.size > 2_000_000) throw new Error("The file is larger than 2 MB");
        const { flow } = await requestJson(`/api/flows/import?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: await file.text(),
        });
        router.push(openHref(flow));
      } finally {
        setImporting(false);
      }
    });
  };

  const loading = flows === null && !loadError;
  const empty = flows !== null && flows.length === 0 && !signedOut;
  const noMatch = flows !== null && flows.length > 0 && visible.length === 0;

  return <main className="mx-auto max-w-6xl space-y-6 p-4 text-foreground sm:p-6">
    <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft aria-hidden="true" className="size-4" /> Back to builder</Link>

    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Flows</h1>
        <p className="text-sm text-muted-foreground">Every agent flow and assistant in your workspace.</p>
      </div>
      {!signedOut && <div className="flex flex-wrap gap-2">
        <Button disabled={importing} onClick={() => fileInput.current?.click()} type="button" variant="outline">
          {importing ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Upload aria-hidden="true" />} Import JSON
        </Button>
        <input accept="application/json,.json" aria-label="Flow file to import" className="sr-only" onChange={(event) => { importFile(event.target.files?.[0]); event.target.value = ""; }} ref={fileInput} tabIndex={-1} type="file" />
        <Link className={buttonVariants({ variant: "outline" })} href="/workspace/templates"><LayoutTemplate aria-hidden="true" /> Templates</Link>
        <Link className={buttonVariants()} href="/?new=1"><Plus aria-hidden="true" /> New flow</Link>
      </div>}
    </div>

    {error && <p className="flex items-start justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert"><span>{error}</span><Button aria-label="Dismiss error" className="size-6 shrink-0" onClick={() => setError("")} size="icon" type="button" variant="ghost"><X aria-hidden="true" /></Button></p>}
    {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}
    {savedTemplate && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm [overflow-wrap:anywhere]" role="status">Saved &ldquo;{savedTemplate}&rdquo; as a template. <Link className="font-medium text-primary hover:underline" href="/workspace/templates">Open Templates</Link></p>}

    {signedOut && <section className="rounded-xl border border-dashed p-10 text-center">
      <h2 className="font-semibold">Sign in to see your flows</h2>
      <p className="mt-1 text-sm text-muted-foreground">Your flows are kept in your workspace.</p>
      <Link className={cn(buttonVariants(), "mt-4")} href="/">Go to sign in</Link>
    </section>}

    {loadError && <section className="rounded-xl border border-destructive/30 p-8 text-center" role="alert">
      <h2 className="font-semibold">Your flows did not load</h2>
      <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
      <Button className="mt-4" onClick={() => void refresh().catch((cause) => setLoadError(cause instanceof Error ? cause.message : "Could not load your flows"))} type="button" variant="outline">Try again</Button>
    </section>}

    {!signedOut && !loadError && <div className="flex flex-wrap items-center gap-3">
      <div className="relative min-w-0 flex-1 sm:max-w-sm">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search flows" className="pl-8" onChange={(event) => setQuery(event.target.value)} placeholder="Search flows" type="search" value={query} />
      </div>
      <div aria-label="Layout" className="flex rounded-lg border p-0.5" role="group">
        <Button aria-label="Show as cards" aria-pressed={view === "cards"} className={cn(view === "cards" && "bg-accent")} onClick={() => chooseView("cards")} size="icon-sm" type="button" variant="ghost"><LayoutGrid aria-hidden="true" /></Button>
        <Button aria-label="Show as table" aria-pressed={view === "table"} className={cn(view === "table" && "bg-accent")} onClick={() => chooseView("table")} size="icon-sm" type="button" variant="ghost"><List aria-hidden="true" /></Button>
      </div>
      {flows && flows.length > 0 && <p aria-live="polite" className="text-sm text-muted-foreground">{query.trim() || activeCategory ? `${visible.length} of ${flows.length}` : `${flows.length} ${flows.length === 1 ? "flow" : "flows"}`}</p>}
    </div>}

    {!signedOut && !loadError && categories.length > 0 && <div aria-label="Filter by category" className="flex flex-wrap gap-1.5" role="group">
      <Button aria-pressed={!activeCategory} className={cn("h-7 rounded-full px-3 text-xs", !activeCategory && "bg-accent")} onClick={() => chooseCategory("")} size="sm" type="button" variant="outline">All</Button>
      {categories.map((item) => {
        const active = activeCategory.toLowerCase() === item.name.toLowerCase();
        return <Button aria-pressed={active} className={cn("h-7 max-w-full rounded-full px-3 text-xs", active && "border-primary bg-primary/10 text-primary")} key={item.name} onClick={() => chooseCategory(active ? "" : item.name)} size="sm" type="button" variant="outline"><Tag aria-hidden="true" className="size-3" /><span className="truncate">{item.name}</span><span className="tabular-nums text-muted-foreground">{item.count}</span></Button>;
      })}
    </div>}

    {loading && <div aria-busy="true" aria-label="Loading flows" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2].map((key) => <div className="h-36 animate-pulse rounded-xl border bg-muted/40" key={key} />)}
    </div>}

    {empty && <section className="rounded-xl border border-dashed p-10 text-center">
      <Workflow aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
      <h2 className="mt-3 font-semibold">No flows yet</h2>
      <p className="mt-1 text-sm text-muted-foreground">Build one on the canvas, or import a file someone exported.</p>
      <Link className={cn(buttonVariants(), "mt-4")} href="/?new=1"><Plus aria-hidden="true" /> New flow</Link>
    </section>}

    {noMatch && <section className="rounded-xl border border-dashed p-8 text-center">
      <h2 className="font-semibold">{query.trim() ? <>Nothing matches &ldquo;{query.trim()}&rdquo;{activeCategory && <> in {activeCategory}</>}</> : <>No flows in {activeCategory}</>}</h2>
      <Button className="mt-3" onClick={() => { setQuery(""); chooseCategory(""); }} type="button" variant="outline">Show all flows</Button>
    </section>}

    {visible.length > 0 && view === "cards" && <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {visible.map((flow) => <li className="flex min-w-0 flex-col rounded-xl border bg-card p-4 transition-colors hover:border-primary/40" key={flow.id}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">{flow.kind === "assistant" ? <Bot aria-hidden="true" className="size-4" /> : <Workflow aria-hidden="true" className="size-4" />}</span>
          <div className="min-w-0 flex-1">
            <Link className="block truncate font-semibold hover:text-primary focus-visible:text-primary" href={openHref(flow)} title={flow.name}>{flow.name}</Link>
            <p className="text-xs text-muted-foreground">{flow.kind === "assistant" ? "Assistant" : "Agentflow"} · {nodeCount(flow)} {nodeCount(flow) === 1 ? "node" : "nodes"}</p>
          </div>
        </div>
        {flow.description && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{flow.description}</p>}
        <CategoryBadges flow={flow} />
        <NodeBadges flow={flow} />
        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          <span className="truncate text-xs text-muted-foreground">Updated {formatUpdated(flow.updatedAt)}</span>
          <RowActions busy={busyId === flow.id} flow={flow} onDelete={setDeleting} onDuplicate={duplicate} onExport={exportFlow} onRename={startRename} onTag={startTagging} onSaveTemplate={(item) => { setError(""); setNotice(""); setSavedTemplate(""); setSavingTemplate(item); }} />
        </div>
      </li>)}
    </ul>}

    {visible.length > 0 && view === "table" && <div className="relative overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr><th className="px-4 py-2.5 font-medium" scope="col">Name</th><th className="px-4 py-2.5 font-medium" scope="col">Type</th><th className="px-4 py-2.5 font-medium" scope="col">Categories</th><th className="px-4 py-2.5 font-medium" scope="col">Nodes</th><th className="px-4 py-2.5 font-medium" scope="col">Updated</th><th className="px-4 py-2.5 text-right font-medium" scope="col"><span className="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>
          {visible.map((flow) => <tr className="border-t" key={flow.id}>
            <td className="max-w-[280px] px-4 py-2.5"><Link className="block truncate font-medium hover:text-primary" href={openHref(flow)} title={flow.name}>{flow.name}</Link></td>
            <td className="px-4 py-2.5 text-muted-foreground">{flow.kind === "assistant" ? "Assistant" : "Agentflow"}</td>
            <td className="max-w-[220px] px-4 py-2.5">{flow.categories?.length ? <CategoryBadges compact flow={flow} /> : <span className="text-muted-foreground">None</span>}</td>
            <td className="px-4 py-2.5"><NodeBadges compact flow={flow} /></td>
            <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{formatUpdated(flow.updatedAt)}</td>
            <td className="px-4 py-2.5"><div className="flex justify-end"><RowActions busy={busyId === flow.id} flow={flow} onDelete={setDeleting} onDuplicate={duplicate} onExport={exportFlow} onRename={startRename} onTag={startTagging} onSaveTemplate={(item) => { setError(""); setNotice(""); setSavedTemplate(""); setSavingTemplate(item); }} /></div></td>
          </tr>)}
        </tbody>
      </table>
    </div>}

    <Dialog onOpenChange={(open) => { if (!open) setRenaming(null); }} open={Boolean(renaming)}>
      <DialogContent>
        <form className="grid gap-4" onSubmit={submitRename}>
          <DialogHeader>
            <DialogTitle>Rename flow</DialogTitle>
            <DialogDescription>The flow ID stays the same, so API calls and embeds keep working.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="rename-flow">Name</Label>
            <Input autoFocus id="rename-flow" maxLength={MAX_NAME} onChange={(event) => setRenameValue(event.target.value)} required value={renameValue} />
            <p className="text-right text-xs text-muted-foreground">{renameValue.length}/{MAX_NAME}</p>
          </div>
          <DialogFooter>
            <Button onClick={() => setRenaming(null)} type="button" variant="outline">Cancel</Button>
            <Button disabled={!renameValue.trim() || busyId === renaming?.id} type="submit">{busyId === renaming?.id ? "Saving…" : "Save name"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog onOpenChange={(open) => { if (!open) setTagging(null); }} open={Boolean(tagging)}>
      <DialogContent>
        <form className="grid gap-4" onSubmit={submitTags}>
          <DialogHeader>
            <DialogTitle>Categories for &ldquo;{tagging?.name}&rdquo;</DialogTitle>
            <DialogDescription>Group flows and assistants so you can filter the list. Separate categories with commas, up to {MAX_CATEGORIES}.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="flow-categories">Categories</Label>
            <Input autoFocus id="flow-categories" onChange={(event) => setTagValue(event.target.value)} placeholder="Support, Sales, Internal" value={tagValue} />
            {tagDraft.length > 0 && <div className="flex flex-wrap gap-1">{tagDraft.map((item) => <Badge key={item} variant="outline">{item}</Badge>)}</div>}
          </div>
          {categories.some((item) => !hasCategory({ categories: tagDraft }, item.name)) && <div className="grid gap-1.5">
            <p className="text-xs text-muted-foreground">Used on other flows</p>
            <div className="flex flex-wrap gap-1">
              {categories.filter((item) => !hasCategory({ categories: tagDraft }, item.name)).map((item) => <Button className="h-7 rounded-full px-2.5 text-xs" disabled={tagDraft.length >= MAX_CATEGORIES} key={item.name} onClick={() => addSuggestion(item.name)} size="sm" type="button" variant="outline"><Plus aria-hidden="true" className="size-3" />{item.name}</Button>)}
            </div>
          </div>}
          <DialogFooter>
            <Button onClick={() => setTagging(null)} type="button" variant="outline">Cancel</Button>
            <Button disabled={busyId === tagging?.id} type="submit">{busyId === tagging?.id ? "Saving…" : "Save categories"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <SaveTemplateDialog flow={savingTemplate} onOpenChange={(open) => { if (!open) setSavingTemplate(null); }} onSaved={(template) => setSavedTemplate(template.name)} open={Boolean(savingTemplate)} />

    <Dialog onOpenChange={(open) => { if (!open) setDeleting(null); }} open={Boolean(deleting)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete &ldquo;{deleting?.name}&rdquo;?</DialogTitle>
          <DialogDescription>This can&apos;t be undone. Its conversations and ratings are deleted with it, its API endpoint, widget and MCP server stop working at once, and flows that call it with Execute Flow will fail. Export it first if you may want it back.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => setDeleting(null)} type="button" variant="outline">Keep it</Button>
          <Button disabled={busyId === deleting?.id} onClick={confirmDelete} type="button" variant="destructive">{busyId === deleting?.id ? "Deleting…" : "Delete flow"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </main>;
}

function CategoryBadges({ flow, compact = false }: { flow: FlowSummary; compact?: boolean }) {
  const labels = flow.categories ?? [];
  if (!labels.length) return null;
  const shown = labels.slice(0, compact ? 2 : 4);
  return <div className={cn("flex min-w-0 flex-wrap gap-1", !compact && "mt-2")}>
    {shown.map((label) => <Badge className="max-w-full" key={label} variant="outline"><Tag aria-hidden="true" className="size-3" /><span className="truncate">{label}</span></Badge>)}
    {labels.length > shown.length && <Badge title={labels.slice(shown.length).join(", ")} variant="outline">+{labels.length - shown.length}</Badge>}
  </div>;
}

function NodeBadges({ flow, compact = false }: { flow: FlowSummary; compact?: boolean }) {
  const types = nodeTypes(flow);
  const shown = types.slice(0, compact ? 3 : 4);
  if (!types.length) return compact ? <span className="text-muted-foreground">Start only</span> : <p className="mt-3 text-xs text-muted-foreground">Only a Start node so far</p>;
  return <div className={cn("flex flex-wrap gap-1", !compact && "mt-3")}>
    {shown.map((type) => <Badge key={type} variant="secondary">{NODE_LABELS[type] ?? type}</Badge>)}
    {types.length > shown.length && <Badge variant="outline">+{types.length - shown.length}</Badge>}
  </div>;
}

type RowActionsProps = {
  flow: FlowSummary;
  busy: boolean;
  onRename: (flow: FlowSummary) => void;
  onTag: (flow: FlowSummary) => void;
  onDuplicate: (flow: FlowSummary) => void;
  onExport: (flow: FlowSummary) => void;
  onDelete: (flow: FlowSummary) => void;
  onSaveTemplate: (flow: FlowSummary) => void;
};

function RowActions({ flow, busy, onRename, onTag, onDuplicate, onExport, onDelete, onSaveTemplate }: RowActionsProps) {
  if (busy) return <LoaderCircle aria-label={`Working on ${flow.name}`} className="size-4 animate-spin text-muted-foreground" />;
  return <div className="flex shrink-0 gap-0.5">
    <Link aria-label={`Conversations with ${flow.name}`} className={buttonVariants({ size: "icon-sm", variant: "ghost" })} href={`/workspace/flows/${encodeURIComponent(flow.id)}/messages`} title="Conversations"><MessagesSquare aria-hidden="true" /></Link>
    <Button aria-label={`Rename ${flow.name}`} onClick={() => onRename(flow)} size="icon-sm" title="Rename" type="button" variant="ghost"><Pencil aria-hidden="true" /></Button>
    <Button aria-label={`Categories for ${flow.name}`} onClick={() => onTag(flow)} size="icon-sm" title="Categories" type="button" variant="ghost"><Tag aria-hidden="true" /></Button>
    <Button aria-label={`Duplicate ${flow.name}`} onClick={() => onDuplicate(flow)} size="icon-sm" title="Duplicate" type="button" variant="ghost"><Copy aria-hidden="true" /></Button>
    {flow.kind !== "assistant" && <Button aria-label={`Save ${flow.name} as a template`} onClick={() => onSaveTemplate(flow)} size="icon-sm" title="Save as template" type="button" variant="ghost"><BookmarkPlus aria-hidden="true" /></Button>}
    <Button aria-label={`Export ${flow.name} as JSON`} onClick={() => onExport(flow)} size="icon-sm" title="Export JSON" type="button" variant="ghost"><Download aria-hidden="true" /></Button>
    <Button aria-label={`Delete ${flow.name}`} className="hover:text-destructive" onClick={() => onDelete(flow)} size="icon-sm" title="Delete" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>
  </div>;
}
