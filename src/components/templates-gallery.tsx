"use client";

import { ArrowLeft, Eye, LayoutTemplate, LoaderCircle, Search, Trash2, Workflow } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlowPreview } from "@/components/flow-preview";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { FlowTemplate, FlowTemplateSummary } from "@/lib/agentflow/templates";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { cn } from "@/lib/utils";

type Tab = "builtIn" | "custom";
type Lists = { builtIn: FlowTemplateSummary[]; custom: FlowTemplateSummary[] };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || `Request failed (${response.status})`);
  return body;
}

async function fetchGraph(id: string): Promise<FlowDefinition> {
  const { template } = await requestJson(`/api/templates/${encodeURIComponent(id)}`, { cache: "no-store" }) as { template: FlowTemplate };
  return template.flowData;
}

function matchesQuery(template: FlowTemplateSummary, term: string): boolean {
  if (!term) return true;
  return [template.name, template.description, ...template.usecases].some((text) => text.toLowerCase().includes(term));
}

export function TemplatesGallery() {
  const router = useRouter();
  const [lists, setLists] = useState<Lists | null>(null);
  const [loadError, setLoadError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [tab, setTab] = useState<Tab>("builtIn");
  const [query, setQuery] = useState("");
  const [usecase, setUsecase] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<FlowTemplateSummary | null>(null);
  const [previewGraph, setPreviewGraph] = useState<{ id: string; flowData?: FlowDefinition; error?: string } | null>(null);
  const [deleting, setDeleting] = useState<FlowTemplateSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setLoadError("");
    const response = await fetch("/api/templates", { cache: "no-store" });
    if (response.status === 401) { setSignedOut(true); setLists({ builtIn: [], custom: [] }); return; }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || body.error || "Could not load templates");
    setSignedOut(false);
    setLists({ builtIn: body.builtIn ?? [], custom: body.custom ?? [] });
  }, []);

  const load = useCallback(() => {
    setLists(null);
    void refresh().catch((cause) => setLoadError(cause instanceof Error ? cause.message : "Could not load templates"));
  }, [refresh]);

  useEffect(() => { load(); }, [load]);

  const current = useMemo(() => (lists ? lists[tab] : []), [lists, tab]);
  const usecases = useMemo(() => {
    const seen = new Map<string, string>();
    for (const template of current) for (const tag of template.usecases) if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [current]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return current.filter((template) => matchesQuery(template, term) && (!usecase || template.usecases.some((tag) => tag.toLowerCase() === usecase.toLowerCase())));
  }, [current, query, usecase]);

  const chooseTab = (next: Tab) => { setTab(next); setUsecase(null); setError(null); };
  const clearFilters = () => { setQuery(""); setUsecase(null); };

  const openPreview = (template: FlowTemplateSummary) => {
    setError(null);
    setPreviewing(template);
    setPreviewGraph({ id: template.id });
    fetchGraph(template.id)
      .then((flowData) => setPreviewGraph((current) => (current?.id === template.id ? { id: template.id, flowData } : current)))
      .catch((cause) => setPreviewGraph((current) => (current?.id === template.id ? { id: template.id, error: cause instanceof Error ? cause.message : "Could not load this template" } : current)));
  };

  const startFromTemplate = async (template: FlowTemplateSummary) => {
    setBusyId(template.id); setError(null); setNotice("");
    try {
      const { flow } = await requestJson("/api/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: template.name, kind: "agentflow", description: template.description.slice(0, 500), flowData: previewGraph?.id === template.id && previewGraph.flowData ? previewGraph.flowData : await fetchGraph(template.id) }),
      });
      router.push(`/?flowId=${encodeURIComponent(flow.id)}`);
    } catch (cause) {
      setError({ id: template.id, message: cause instanceof Error ? cause.message : "Could not make a flow from this template" });
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    const template = deleting;
    if (!template) return;
    setBusyId(template.id); setError(null); setNotice("");
    try {
      await requestJson(`/api/templates/${encodeURIComponent(template.id)}`, { method: "DELETE" });
      setDeleting(null);
      setLists((previous) => previous && { ...previous, custom: previous.custom.filter((item) => item.id !== template.id) });
      setNotice(`Deleted the template "${template.name}".`);
    } catch (cause) {
      setError({ id: template.id, message: cause instanceof Error ? cause.message : "Could not delete this template" });
    } finally {
      setBusyId(null);
    }
  };

  const loading = lists === null && !loadError;
  const ready = lists !== null && !signedOut && !loadError;
  const customEmpty = ready && tab === "custom" && lists.custom.length === 0;
  const noMatch = ready && current.length > 0 && visible.length === 0;

  return <main className="mx-auto max-w-6xl space-y-6 p-4 text-foreground sm:p-6">
    <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft aria-hidden="true" className="size-4" /> Back to builder</Link>

    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Templates</h1>
        <p className="text-sm text-muted-foreground">Start a flow from a working pattern, then change it to fit.</p>
      </div>
      <Link className={buttonVariants({ variant: "outline" })} href="/workspace/flows"><Workflow aria-hidden="true" /> Your flows</Link>
    </div>

    {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}

    {signedOut && <section className="rounded-xl border border-dashed p-10 text-center">
      <h2 className="font-semibold">Sign in to use templates</h2>
      <p className="mt-1 text-sm text-muted-foreground">A template becomes a flow in your workspace.</p>
      <Link className={cn(buttonVariants(), "mt-4")} href="/">Go to sign in</Link>
    </section>}

    {loadError && <section className="rounded-xl border border-destructive/30 p-8 text-center" role="alert">
      <h2 className="font-semibold">Templates did not load</h2>
      <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
      <Button className="mt-4" onClick={load} type="button" variant="outline">Try again</Button>
    </section>}

    {!signedOut && !loadError && <div className="space-y-3">
      <Tabs onValueChange={(value) => chooseTab(value as Tab)} value={tab}>
        <TabsList aria-label="Which templates">
          <TabsTrigger value="builtIn">Built-in</TabsTrigger>
          <TabsTrigger value="custom">Yours{lists ? ` (${lists.custom.length})` : ""}</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search templates" className="pl-8" onChange={(event) => setQuery(event.target.value)} placeholder="Search templates" type="search" value={query} />
        </div>
        {ready && current.length > 0 && <p aria-live="polite" className="text-sm text-muted-foreground">{visible.length === current.length ? `${current.length} ${current.length === 1 ? "template" : "templates"}` : `${visible.length} of ${current.length}`}</p>}
      </div>
      {usecases.length > 0 && <div aria-label="Filter by use case" className="flex flex-wrap gap-1.5" role="group">
        {usecases.map((tag) => {
          const active = usecase?.toLowerCase() === tag.toLowerCase();
          return <Button aria-pressed={active} className={cn("h-7 rounded-full px-3 text-xs", active && "border-primary bg-primary/10 text-primary")} key={tag} onClick={() => setUsecase(active ? null : tag)} size="sm" type="button" variant="outline">{tag}</Button>;
        })}
      </div>}
    </div>}

    {loading && <div aria-busy="true" aria-label="Loading templates" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2].map((key) => <div className="h-44 animate-pulse rounded-xl border bg-muted/40" key={key} />)}
    </div>}

    {customEmpty && <section className="rounded-xl border border-dashed p-10 text-center">
      <LayoutTemplate aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
      <h2 className="mt-3 font-semibold">You have not saved any templates yet</h2>
      <p className="mt-1 text-sm text-muted-foreground">On the Flows list, use Save as template on a flow you want to reuse. Its credentials stay behind.</p>
      <Link className={cn(buttonVariants(), "mt-4")} href="/workspace/flows">Go to your flows</Link>
    </section>}

    {noMatch && <section className="rounded-xl border border-dashed p-8 text-center">
      <h2 className="font-semibold">No template matches these filters</h2>
      <Button className="mt-3" onClick={clearFilters} type="button" variant="outline">Clear filters</Button>
    </section>}

    {ready && visible.length > 0 && <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {visible.map((template) => <li className="flex min-w-0 flex-col rounded-xl border bg-card p-4 transition-colors hover:border-primary/40" key={template.id}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><LayoutTemplate aria-hidden="true" className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold" title={template.name}>{template.name}</h2>
            <p className="text-xs text-muted-foreground">{template.nodeCount} {template.nodeCount === 1 ? "node" : "nodes"}</p>
          </div>
          {!template.builtIn && <Button aria-label={`Delete ${template.name}`} className="shrink-0 hover:text-destructive" disabled={busyId === template.id} onClick={() => { setError(null); setDeleting(template); }} size="icon-sm" title="Delete template" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>}
        </div>
        {template.description && <p className="mt-2 line-clamp-3 text-sm [overflow-wrap:anywhere] text-muted-foreground">{template.description}</p>}
        {template.usecases.length > 0 && <div className="mt-3 flex flex-wrap gap-1">{template.usecases.map((tag) => <Badge className="max-w-full truncate" key={tag} variant="secondary">{tag}</Badge>)}</div>}
        {error?.id === template.id && !deleting && <p className="mt-3 text-sm text-destructive" role="alert">{error.message}</p>}
        <div className="mt-auto flex flex-wrap justify-end gap-2 pt-4">
          <Button onClick={() => openPreview(template)} type="button" variant="outline"><Eye aria-hidden="true" /> Preview</Button>
          <UseButton busy={busyId === template.id} disabled={busyId !== null} name={template.name} onClick={() => void startFromTemplate(template)} />
        </div>
      </li>)}
    </ul>}

    <Dialog onOpenChange={(open) => { if (!open) setPreviewing(null); }} open={Boolean(previewing)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
        {previewing && <>
          <DialogHeader>
            <DialogTitle className="pr-8 [overflow-wrap:anywhere]">{previewing.name}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere] whitespace-pre-line">{previewing.description || "No description."}</DialogDescription>
          </DialogHeader>
          <div className="h-[60vh] min-h-64 overflow-hidden rounded-lg border">
            {previewGraph?.flowData
              ? <FlowPreview flowData={previewGraph.flowData} />
              : previewGraph?.error
                ? <div className="grid size-full place-items-center p-6 text-center text-sm text-destructive" role="alert">{previewGraph.error}</div>
                : <div aria-busy="true" aria-label="Loading preview" className="size-full animate-pulse bg-muted/40" />}
          </div>
          {error?.id === previewing.id && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
          <DialogFooter className="items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">{previewing.nodeCount} nodes. You pick your own model key and stores after it opens.</p>
            <UseButton busy={busyId === previewing.id} disabled={busyId !== null} name={previewing.name} onClick={() => void startFromTemplate(previewing)} />
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>

    <Dialog onOpenChange={(open) => { if (!open) setDeleting(null); }} open={Boolean(deleting)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">Delete the template &ldquo;{deleting?.name}&rdquo;?</DialogTitle>
          <DialogDescription>It leaves your Yours tab for good. Flows you already made from it are separate copies and keep working.</DialogDescription>
        </DialogHeader>
        {error && deleting && error.id === deleting.id && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
        <DialogFooter>
          <Button onClick={() => setDeleting(null)} type="button" variant="outline">Keep it</Button>
          <Button disabled={busyId === deleting?.id} onClick={() => void confirmDelete()} type="button" variant="destructive">{busyId === deleting?.id ? "Deleting…" : "Delete template"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </main>;
}

function UseButton({ busy, disabled, name, onClick }: { busy: boolean; disabled: boolean; name: string; onClick: () => void }) {
  return <Button aria-label={`Use template ${name}`} disabled={disabled} onClick={onClick} type="button">
    {busy ? <><LoaderCircle aria-hidden="true" className="animate-spin" /> Creating…</> : "Use template"}
  </Button>;
}
