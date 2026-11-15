"use client";

import { ArrowLeft, Code2, Eye, FileText, Globe, History, Pencil, Plus, RefreshCw, Search, Trash2, Type, Upload } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CODE_LANGUAGES, DEFAULT_METADATA_KEYS, LOADER_TYPES, SPLITTER_TYPES, type LoaderType, type SplitterConfig, type StoreStatus, type UpsertCounts } from "@/lib/agentflow/document-config";

type Store = { id: string; name: string; description: string; chunkCount: number; semantic: boolean; credentialId?: string; status: StoreStatus; documentCount: number; lastUpsertAt?: string };
type StoreDetail = Store & { usedBy: { id: string; name: string }[] };
type Credential = { id: string; name: string; provider: string };
type Loader = { id: string; name: string; chunkCount: number; size: number; loader?: LoaderType; status?: "SYNC" | "SYNCING" | "ERROR"; error?: string; lastResult?: UpsertCounts; options?: { splitter?: SplitterConfig } };
type Chunk = { id: string; documentId: string; name: string; index: number; text: string; metadata?: Record<string, unknown>; score?: number };
type PreviewChunk = { text: string; characters: number; metadata: Record<string, unknown> };
type HistoryEntry = { id: string; documentName?: string; action: string; counts: UpsertCounts; at: string };
type Usage = { usedBytes: number; limitBytes: number };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "The request failed");
  return body;
}

const statusTone: Record<StoreStatus, string> = {
  EMPTY: "bg-muted text-muted-foreground",
  SYNCING: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  UPSERTING: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  UPSERTED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  STALE: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function countsText(counts?: UpsertCounts) {
  return counts ? `${counts.added} added · ${counts.skipped} skipped · ${counts.deleted} deleted${counts.updated ? ` · ${counts.updated} updated` : ""}` : "";
}

function Panel({ title, icon, actions, children }: { title: string; icon?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold">{icon}{title}</h3>{actions}</div>
      {children}
    </section>
  );
}

export function DocumentStoreManager() {
  const [stores, setStores] = useState<Store[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StoreDetail | null>(null);
  const [loaders, setLoaders] = useState<Loader[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // New store form.
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [semantic, setSemantic] = useState(true);
  const [credentialId, setCredentialId] = useState("");

  // Store rename.
  const [editingStore, setEditingStore] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");

  // Loader form.
  const [loaderType, setLoaderType] = useState<LoaderType>("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [selector, setSelector] = useState("");
  const [pastedName, setPastedName] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [splitter, setSplitter] = useState<SplitterConfig>({ type: "recursive", chunkSize: 1200, chunkOverlap: 180 });
  const [metadataText, setMetadataText] = useState("{}");
  const [omitKeys, setOmitKeys] = useState<string[]>([]);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [previewLimit, setPreviewLimit] = useState(10);
  const [preview, setPreview] = useState<{ total: number; characters: number; chunks: PreviewChunk[] } | null>(null);
  const [lastCounts, setLastCounts] = useState<UpsertCounts | null>(null);

  // Chunk browser.
  const [openLoader, setOpenLoader] = useState<string | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [chunkPage, setChunkPage] = useState(1);
  const [chunkTotal, setChunkTotal] = useState(0);
  const [editingChunk, setEditingChunk] = useState<string | null>(null);
  const [chunkText, setChunkText] = useState("");
  const [chunkMetadata, setChunkMetadata] = useState("{}");

  // Retrieval test and history.
  const [query, setQuery] = useState("");
  const [topK, setTopK] = useState(5);
  const [filterText, setFilterText] = useState("");
  const [results, setResults] = useState<Chunk[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [apiFor, setApiFor] = useState<string | null>(null);

  const refreshStores = useCallback(async () => {
    const result = await requestJson("/api/document-stores", { cache: "no-store" });
    setStores(result.stores);
    setUsage(result.usage ?? null);
    setSelectedId((current) => current && result.stores.some((store: Store) => store.id === current) ? current : result.stores[0]?.id ?? null);
  }, []);

  const loadStore = useCallback(async (id: string) => {
    const [storeResult, documentResult] = await Promise.all([
      requestJson(`/api/document-stores/${encodeURIComponent(id)}`, { cache: "no-store" }),
      requestJson(`/api/document-stores/${encodeURIComponent(id)}/documents`, { cache: "no-store" }),
    ]);
    setDetail(storeResult.store);
    setLoaders(documentResult.documents);
  }, []);

  const loadHistory = useCallback(async (id: string, from = "", to = "") => {
    const params = new URLSearchParams();
    if (from) params.set("from", new Date(from).toISOString());
    if (to) params.set("to", new Date(`${to}T23:59:59`).toISOString());
    const result = await requestJson(`/api/document-stores/${encodeURIComponent(id)}/history?${params}`, { cache: "no-store" });
    setHistory(result.history);
  }, []);

  useEffect(() => { void refreshStores().catch((cause) => setError(cause.message)); }, [refreshStores]);
  const [serverModelKeys, setServerModelKeys] = useState(false);
  useEffect(() => {
    void requestJson("/api/credentials", { cache: "no-store" }).then((result) => {
      setCredentials(result.credentials);
      // Default to the user's own OpenAI key for embeddings.
      const ownKey = (result.credentials as Credential[]).find((item) => item.provider === "openai");
      if (ownKey) setCredentialId((current) => current || ownKey.id);
    }).catch(() => undefined);
    void requestJson("/api/auth/me", { cache: "no-store" }).then((result) => setServerModelKeys(result.serverModelKeys === true)).catch(() => undefined);
  }, []);
  useEffect(() => {
    setResults([]); setPreview(null); setOpenLoader(null); setReplaceId(null); setLastCounts(null); setEditingStore(false);
    if (!selectedId) { setDetail(null); setLoaders([]); setHistory([]); return; }
    void loadStore(selectedId).catch((cause) => setError(cause.message));
    void loadHistory(selectedId).catch(() => undefined);
  }, [selectedId, loadStore, loadHistory]);

  // Processing runs in the background: while any loader is SYNCING, re-read the store every 2 seconds and say
  // when it finishes. The page can be left; the work carries on.
  const syncing = loaders.filter((loader) => loader.status === "SYNCING").map((loader) => loader.id).join(",");
  const watched = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (!syncing || !selectedId) return;
    for (const loader of loaders) if (loader.status === "SYNCING") watched.current.set(loader.id, loader.name);
    const timer = window.setInterval(() => { void loadStore(selectedId).catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
    // `loaders` is read only to note which ones are working; the poll restarts when that set changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncing, selectedId, loadStore]);
  useEffect(() => {
    if (!watched.current.size) return;
    const finished = loaders.filter((loader) => watched.current.has(loader.id) && loader.status !== "SYNCING");
    if (!finished.length) return;
    for (const loader of finished) watched.current.delete(loader.id);
    const failed = finished.filter((loader) => loader.status === "ERROR");
    const done = finished.filter((loader) => loader.status === "SYNC");
    if (done.length === 1 && done[0].lastResult) setLastCounts(done[0].lastResult);
    const parts = [
      done.length ? `Processed ${done.length === 1 ? done[0].name : `${done.length} loaders`}${done.length === 1 && done[0].lastResult ? `: ${countsText(done[0].lastResult)}` : ""}.` : "",
      failed.length ? `${failed.length} failed: ${failed.map((loader) => `${loader.name} (${loader.error ?? "error"})`).join("; ")}.` : "",
    ].filter(Boolean);
    setNotice(parts.join(" "));
    void refreshStores().catch(() => undefined);
    if (selectedId) void loadHistory(selectedId).catch(() => undefined);
  }, [loaders, refreshStores, loadHistory, selectedId]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); }
    finally { setBusy(false); }
  };

  const storeUrl = (suffix = "") => `/api/document-stores/${encodeURIComponent(selectedId ?? "")}${suffix}`;

  const createStore = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await requestJson("/api/document-stores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description, semantic, ...(credentialId ? { credentialId } : {}) }) });
      await refreshStores(); setSelectedId(result.store.id); setName(""); setDescription(""); setNotice("Document store created. Add a loader to fill it.");
    });
  };

  const saveStoreDetails = (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    void run(async () => {
      await requestJson(storeUrl(), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: editName, description: editDescription, semantic: detail.semantic, ...(detail.credentialId ? { credentialId: detail.credentialId } : {}) }) });
      setEditingStore(false); await refreshStores(); await loadStore(detail.id); setNotice("Store details saved.");
    });
  };

  /** Builds the loader request body from the form. */
  const loaderForm = () => {
    let metadata: unknown;
    try { metadata = JSON.parse(metadataText || "{}"); } catch { throw new Error("Metadata must be a JSON object"); }
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) throw new Error("Metadata must be a JSON object");
    const data = new FormData();
    const options = { splitter, metadata, omitMetadataKeys: omitKeys, ...(loaderType === "url" && selector.trim() ? { selector: selector.trim() } : {}) };
    data.set("options", JSON.stringify(options));
    // When re-processing, an empty source field reuses the stored file, page or text.
    const needsSource = !replaceId || (loaderType === "file" ? Boolean(file) : loaderType === "url" ? Boolean(url.trim()) : Boolean(pastedText.trim()));
    if (needsSource) {
      data.set("loader", loaderType);
      if (loaderType === "file") { if (!file) throw new Error("Choose a file"); data.set("file", file); }
      if (loaderType === "url") { if (!url.trim()) throw new Error("Enter a page URL"); data.set("url", url.trim()); }
      if (loaderType === "text") { if (!pastedText.trim()) throw new Error("Enter some text"); data.set("name", pastedName || "Pasted text"); data.set("text", pastedText); }
    }
    return data;
  };

  const previewSource = () => void run(async () => {
    const data = loaderForm();
    if (!data.has("loader")) throw new Error("Choose a source to preview");
    data.set("limit", String(previewLimit));
    setPreview(await requestJson(storeUrl("/preview"), { method: "POST", body: data }));
  });

  const processSource = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const data = loaderForm();
      const result = await requestJson(replaceId ? storeUrl(`/documents/${encodeURIComponent(replaceId)}`) : storeUrl("/documents"), { method: replaceId ? "PUT" : "POST", body: data });
      setLastCounts(null); setPreview(null); setFile(null); setReplaceId(null);
      const input = document.getElementById("store-file") as HTMLInputElement | null; if (input) input.value = "";
      await Promise.all([refreshStores(), loadStore(selectedId!)]);
      setNotice(`Processing ${result.document.name} in the background. You can leave this page; it carries on.`);
    });
  };

  const editLoaderSettings = (loader: Loader) => {
    setReplaceId(loader.id);
    setLoaderType(loader.loader ?? "file");
    if (loader.options?.splitter) setSplitter(loader.options.splitter);
    setNotice(`Editing ${loader.name}. Change the settings, preview, then process to re-upsert. Leave the source empty to reuse the stored one.`);
    document.getElementById("loader-form")?.scrollIntoView({ behavior: "smooth" });
  };

  const removeLoader = (loader: Loader) => {
    if (!window.confirm(`Delete ${loader.name} and its chunks?`)) return;
    void run(async () => {
      await requestJson(storeUrl(`/documents/${encodeURIComponent(loader.id)}`), { method: "DELETE" });
      if (openLoader === loader.id) setOpenLoader(null);
      setResults([]); await Promise.all([refreshStores(), loadStore(selectedId!)]);
    });
  };

  const loadChunks = useCallback(async (loaderId: string, page: number) => {
    const result = await requestJson(storeUrl(`/documents/${encodeURIComponent(loaderId)}/chunks?page=${page}&pageSize=20`), { cache: "no-store" });
    setChunks(result.chunks); setChunkTotal(result.total); setChunkPage(result.page);
    // storeUrl depends on selectedId only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const toggleChunks = (loaderId: string) => {
    if (openLoader === loaderId) { setOpenLoader(null); return; }
    setOpenLoader(loaderId); setEditingChunk(null);
    void run(() => loadChunks(loaderId, 1));
  };

  const startEditChunk = (chunk?: Chunk) => {
    setEditingChunk(chunk?.id ?? "__new");
    setChunkText(chunk?.text ?? "");
    setChunkMetadata(JSON.stringify(chunk?.metadata ?? {}, null, 2));
  };

  const saveChunk = () => void run(async () => {
    let metadata: unknown;
    try { metadata = JSON.parse(chunkMetadata || "{}"); } catch { throw new Error("Chunk metadata must be a JSON object"); }
    const body = JSON.stringify({ text: chunkText, metadata });
    if (editingChunk === "__new") await requestJson(storeUrl(`/documents/${encodeURIComponent(openLoader!)}/chunks`), { method: "POST", headers: { "Content-Type": "application/json" }, body });
    else await requestJson(storeUrl(`/chunks/${encodeURIComponent(editingChunk!)}`), { method: "PATCH", headers: { "Content-Type": "application/json" }, body });
    setEditingChunk(null);
    await Promise.all([loadChunks(openLoader!, chunkPage), refreshStores(), loadStore(selectedId!)]);
    setNotice("Chunk saved and re-embedded.");
  });

  const removeChunk = (chunk: Chunk) => {
    if (!window.confirm(`Delete chunk ${chunk.index + 1}?`)) return;
    void run(async () => {
      await requestJson(storeUrl(`/chunks/${encodeURIComponent(chunk.id)}`), { method: "DELETE" });
      await Promise.all([loadChunks(openLoader!, chunkPage), refreshStores(), loadStore(selectedId!)]);
    });
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      let metadataFilter: unknown;
      if (filterText.trim()) { try { metadataFilter = JSON.parse(filterText); } catch { throw new Error("Metadata filter must be a JSON object"); } }
      const result = await requestJson(storeUrl("/search"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, topK, ...(metadataFilter ? { metadataFilter } : {}) }) });
      setResults(result.chunks);
    });
  };

  const refreshAll = () => {
    if (!window.confirm("Re-run every loader from its stored source? Unchanged chunks are skipped.")) return;
    void run(async () => {
      const result = await requestJson(storeUrl("/refresh"), { method: "POST" });
      await Promise.all([refreshStores(), loadStore(selectedId!)]);
      setNotice(`Refreshing ${result.started} loader${result.started === 1 ? "" : "s"} in the background.`);
    });
  };

  const removeStore = () => {
    if (!selectedId || !window.confirm("Delete this document store, its loaders, chunks and vectors?")) return;
    void run(async () => { await requestJson(storeUrl(), { method: "DELETE" }); await refreshStores(); });
  };

  const removeHistory = (ids: string[]) => void run(async () => {
    await requestJson(storeUrl("/history"), { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
    await loadHistory(selectedId!, historyFrom, historyTo);
  });

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const selected = detail && detail.id === selectedId ? detail : null;
  const usagePercent = usage ? Math.min(100, (usage.usedBytes / usage.limitBytes) * 100) : 0;
  const splitterInfo = SPLITTER_TYPES.find((item) => item.id === splitter.type);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6 text-foreground">
      <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft className="size-4" /> Back to builder</Link>
      <div><h1 className="text-2xl font-semibold">Document stores</h1><p className="text-sm text-muted-foreground">Load files, web pages or text, tune how they split, then attach the store to an Agent or Retriever node.</p></div>
      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}
      <div className="grid gap-6 md:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-5">
          {usage && (
            <div className="space-y-1.5 rounded-lg border p-3 text-xs">
              <div className="flex justify-between"><span className="font-semibold">Database storage</span><span className="text-muted-foreground">{formatBytes(usage.usedBytes)} of {formatBytes(usage.limitBytes)}</span></div>
              <div aria-label="Storage used" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round(usagePercent)} className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar"><div className={`h-full ${usagePercent > 85 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${usagePercent}%` }} /></div>
              {usagePercent > 85 && <p className="text-destructive">Storage is nearly full. Delete loaders you no longer need.</p>}
            </div>
          )}
          <div className="space-y-2"><h2 className="text-sm font-semibold">Your stores</h2>{stores.map((store) => <button className={`w-full rounded-lg border p-3 text-left text-sm ${selectedId === store.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`} key={store.id} onClick={() => setSelectedId(store.id)} type="button"><span className="flex items-center justify-between gap-2"><strong className="truncate">{store.name}</strong><span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${statusTone[store.status]}`}>{store.status}</span></span><span className="text-xs text-muted-foreground">{store.documentCount} loader{store.documentCount === 1 ? "" : "s"} · {store.chunkCount} chunks</span></button>)}{!stores.length && <p className="text-sm text-muted-foreground">No document stores yet.</p>}</div>
          <form className="space-y-3 rounded-lg border p-3" onSubmit={createStore}><h2 className="text-sm font-semibold">New store</h2><Label htmlFor="store-name">Name</Label><Input id="store-name" maxLength={100} onChange={(event) => setName(event.target.value)} required value={name} /><Label htmlFor="store-description">Description</Label><Textarea id="store-description" maxLength={2000} onChange={(event) => setDescription(event.target.value)} value={description} /><label className="flex items-center gap-2 text-xs"><input checked={semantic} onChange={(event) => setSemantic(event.target.checked)} type="checkbox" />Semantic search with OpenAI embeddings</label>{semantic && <><Label htmlFor="store-credential">Embedding credential</Label><Select onValueChange={(value) => setCredentialId(value === "__server" ? "" : String(value ?? ""))} value={credentialId || "__server"}><SelectTrigger id="store-credential"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__server">{serverModelKeys ? "Server default" : "Choose your key"}</SelectItem>{credentials.filter((item) => item.provider === "openai").map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">{credentials.some((item) => item.provider === "openai") ? "Your OpenAI key embeds the text (text-embedding-3-small) for Atlas Vector Search; text ranking is used until the index is ready." : <>Add your own OpenAI API key in <a className="text-primary underline" href="/workspace/resources">Credentials</a> first, or turn semantic search off.</>}</p></>}<Button disabled={busy} type="submit"><Plus /> Create store</Button></form>
        </aside>

        <section className="min-w-0 space-y-6">
          {selected ? <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              {editingStore ? (
                <form className="grid flex-1 gap-2" onSubmit={saveStoreDetails}><Input aria-label="Store name" maxLength={100} onChange={(event) => setEditName(event.target.value)} required value={editName} /><Textarea aria-label="Store description" maxLength={2000} onChange={(event) => setEditDescription(event.target.value)} value={editDescription} /><div className="flex gap-2"><Button disabled={busy} size="sm" type="submit">Save</Button><Button onClick={() => setEditingStore(false)} size="sm" type="button" variant="outline">Cancel</Button></div></form>
              ) : (
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-xl font-semibold">{selected.name}<span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusTone[selected.status]}`}>{selected.status}</span></h2>
                  <p className="text-sm text-muted-foreground">{selected.description || "No description"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{selected.semantic ? "Semantic search" : "Text ranking only"} · {selected.chunkCount} chunks{selected.lastUpsertAt ? ` · last upsert ${new Date(selected.lastUpsertAt).toLocaleString()}` : ""}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Used by: {selected.usedBy.length ? selected.usedBy.map((flow) => flow.name).join(", ") : "no flows yet"}</p>
                </div>
              )}
              {!editingStore && <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => { setEditingStore(true); setEditName(selected.name); setEditDescription(selected.description); }} size="sm" type="button" variant="outline"><Pencil /> Rename</Button><Button disabled={busy || !loaders.length} onClick={refreshAll} size="sm" type="button" variant="outline"><RefreshCw /> Refresh all</Button><Button disabled={busy} onClick={removeStore} size="sm" type="button" variant="destructive"><Trash2 /> Delete store</Button></div>}
            </div>

            <form className="space-y-4 rounded-lg border p-4" id="loader-form" onSubmit={processSource}>
              <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{replaceId ? `Re-process ${loaders.find((item) => item.id === replaceId)?.name ?? "loader"}` : "Add a document loader"}</h3>{replaceId && <Button onClick={() => { setReplaceId(null); setNotice(""); }} size="sm" type="button" variant="ghost">Cancel</Button>}</div>
              <div className="grid grid-cols-3 gap-2">
                {LOADER_TYPES.map((item) => <button aria-pressed={loaderType === item.id} className={`rounded-lg border px-3 py-2 text-left text-xs ${loaderType === item.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`} key={item.id} onClick={() => setLoaderType(item.id)} type="button"><span className="flex items-center gap-1.5 font-semibold">{item.id === "file" ? <FileText className="size-3.5" /> : item.id === "url" ? <Globe className="size-3.5" /> : <Type className="size-3.5" />}{item.label}</span><span className="mt-0.5 block text-muted-foreground">{item.detail}</span></button>)}
              </div>
              {loaderType === "file" && <div className="grid gap-1.5"><Label htmlFor="store-file">File {replaceId && <span className="font-normal text-muted-foreground">(optional: leave empty to reuse the stored file)</span>}</Label><Input accept=".pdf,.docx,.txt,.md,.csv,.json,.jsonl,.html,.htm" id="store-file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} type="file" /></div>}
              {loaderType === "url" && <div className="grid gap-3 sm:grid-cols-[1fr_200px]"><div className="grid gap-1.5"><Label htmlFor="store-url">Page URL</Label><Input id="store-url" onChange={(event) => setUrl(event.target.value)} placeholder="https://docs.example.com/guide" type="url" value={url} /></div><div className="grid gap-1.5"><Label htmlFor="store-selector">CSS selector</Label><Input id="store-selector" onChange={(event) => setSelector(event.target.value)} placeholder="main, article" value={selector} /></div><p className="text-xs text-muted-foreground sm:col-span-2">The host must be in the server&apos;s OUTBOUND_ALLOWED_HOSTS. Pages that need a browser to render are not supported.</p></div>}
              {loaderType === "text" && <div className="grid gap-2"><Label htmlFor="store-text-name">Name</Label><Input id="store-text-name" maxLength={255} onChange={(event) => setPastedName(event.target.value)} placeholder="Return policy" value={pastedName} /><Label htmlFor="store-text">Text</Label><Textarea className="min-h-32" id="store-text" onChange={(event) => setPastedText(event.target.value)} value={pastedText} /></div>}

              <div className="grid gap-3 rounded-md bg-muted/30 p-3 sm:grid-cols-2">
                <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="splitter-type">Text splitter</Label><Select onValueChange={(value) => setSplitter((current) => ({ ...current, type: value as SplitterConfig["type"], chunkSize: value === "token" ? Math.min(current.chunkSize, 500) : current.chunkSize, chunkOverlap: value === "token" ? Math.min(current.chunkOverlap, 50) : current.chunkOverlap }))} value={splitter.type}><SelectTrigger id="splitter-type"><SelectValue /></SelectTrigger><SelectContent>{SPLITTER_TYPES.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">{splitterInfo?.detail}</p></div>
                <div className="grid gap-1.5"><Label htmlFor="chunk-size">Chunk size {splitter.type === "token" ? "(tokens)" : "(characters)"}</Label><Input id="chunk-size" max={4000} min={50} onChange={(event) => setSplitter((current) => ({ ...current, chunkSize: Number(event.target.value) }))} type="number" value={splitter.chunkSize} /></div>
                <div className="grid gap-1.5"><Label htmlFor="chunk-overlap">Chunk overlap</Label><Input id="chunk-overlap" max={splitter.chunkSize - 1} min={0} onChange={(event) => setSplitter((current) => ({ ...current, chunkOverlap: Number(event.target.value) }))} type="number" value={splitter.chunkOverlap} /></div>
                {splitter.type === "character" && <div className="grid gap-1.5"><Label htmlFor="splitter-separator">Separator</Label><Input id="splitter-separator" maxLength={20} onChange={(event) => setSplitter((current) => ({ ...current, separator: event.target.value }))} placeholder="\n\n" value={splitter.separator ?? ""} /></div>}
                {splitter.type === "code" && <div className="grid gap-1.5"><Label htmlFor="splitter-language">Language</Label><Select onValueChange={(value) => setSplitter((current) => ({ ...current, language: value as SplitterConfig["language"] }))} value={splitter.language ?? "js"}><SelectTrigger id="splitter-language"><SelectValue /></SelectTrigger><SelectContent>{CODE_LANGUAGES.map((language) => <SelectItem key={language} value={language}>{language}</SelectItem>)}</SelectContent></Select></div>}
                <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="loader-metadata">Additional metadata (JSON)</Label><Textarea className="min-h-14 font-mono text-xs" id="loader-metadata" onChange={(event) => setMetadataText(event.target.value)} value={metadataText} /></div>
                <fieldset className="grid gap-1.5 sm:col-span-2"><legend className="text-sm font-medium">Omit default metadata</legend><div className="flex flex-wrap gap-3 text-xs">{DEFAULT_METADATA_KEYS.map((key) => <label className="flex items-center gap-1.5" key={key}><input checked={omitKeys.includes(key) || omitKeys.includes("*")} onChange={(event) => setOmitKeys((current) => event.target.checked ? [...current.filter((item) => item !== "*"), key] : current.filter((item) => item !== key && item !== "*"))} type="checkbox" /><code>{key}</code></label>)}</div></fieldset>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy} onClick={previewSource} type="button" variant="outline"><Eye /> Preview chunks</Button>
                <Label className="text-xs font-normal text-muted-foreground" htmlFor="preview-limit">Show</Label><Input className="h-8 w-16" id="preview-limit" max={100} min={1} onChange={(event) => setPreviewLimit(Number(event.target.value))} type="number" value={previewLimit} />
                <Button className="ml-auto" disabled={busy} type="submit"><Upload /> {busy ? "Processing…" : replaceId ? "Re-process and upsert" : "Process and upsert"}</Button>
              </div>
              {lastCounts && <p className="text-xs text-muted-foreground">Last upsert: {countsText(lastCounts)}</p>}
              {preview && <div className="space-y-2"><p className="text-xs text-muted-foreground">{preview.total} chunks from {preview.characters.toLocaleString()} characters. Showing {preview.chunks.length}. Nothing is saved until you process.</p>{preview.chunks.map((chunk, index) => <div className="rounded-md bg-muted/40 p-3 text-xs" key={index}><p className="mb-1 font-semibold">Chunk {index + 1} · {chunk.characters} characters</p><p className="whitespace-pre-wrap">{chunk.text}</p><p className="mt-1 font-mono text-[10px] text-muted-foreground">{JSON.stringify(chunk.metadata)}</p></div>)}</div>}
            </form>

            <Panel icon={<FileText className="size-4" />} title="Loaders">
              {loaders.map((loader) => (
                <div className="rounded-lg border" key={loader.id}>
                  <div className="flex flex-wrap items-center gap-3 p-3 text-sm">
                    <span className="min-w-0 flex-1"><strong className="block truncate">{loader.name}</strong><span className="text-xs text-muted-foreground">{LOADER_TYPES.find((item) => item.id === (loader.loader ?? "file"))?.label} · {SPLITTER_TYPES.find((item) => item.id === (loader.options?.splitter?.type ?? "recursive"))?.label} · {loader.chunkCount} chunks{loader.lastResult ? ` · ${countsText(loader.lastResult)}` : ""}</span>{loader.error && <span className="block text-xs text-destructive">{loader.error}</span>}</span>
                    <Badge variant={loader.status === "ERROR" ? "destructive" : "secondary"}>{loader.status === "SYNCING" ? "Processing…" : loader.status ?? "SYNC"}</Badge>
                    <Button disabled={busy} onClick={() => toggleChunks(loader.id)} size="sm" type="button" variant="ghost">{openLoader === loader.id ? "Hide chunks" : "Chunks"}</Button>
                    <Button aria-label={`Edit settings for ${loader.name}`} disabled={busy} onClick={() => editLoaderSettings(loader)} size="icon-sm" type="button" variant="ghost"><Pencil /></Button>
                    <Button aria-label={`View API for ${loader.name}`} onClick={() => setApiFor(apiFor === loader.id ? null : loader.id)} size="icon-sm" type="button" variant="ghost"><Code2 /></Button>
                    <Button aria-label={`Delete ${loader.name}`} disabled={busy} onClick={() => removeLoader(loader)} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button>
                  </div>
                  {apiFor === loader.id && <div className="space-y-2 border-t p-3 text-xs"><p className="text-muted-foreground">Upsert programmatically. Replace this loader&apos;s content (omit <code>replaceExisting</code> to add the file as a new loader with these settings). Requests use your signed-in session until API keys arrive.</p><pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-[11px]">{`curl -X POST ${origin}/api/v1/document-store/upsert/${selected.id} \\
  -F "docId=${loader.id}" \\
  -F "replaceExisting=true" \\
  -F "files=@document.pdf" \\
  -F 'splitter={"name":"${loader.options?.splitter?.type ?? "recursive"}","config":{"chunkSize":${loader.options?.splitter?.chunkSize ?? 1200},"chunkOverlap":${loader.options?.splitter?.chunkOverlap ?? 180}}}' \\
  -F 'metadata={"team":"support"}'`}</pre><p className="text-muted-foreground">Overridable keys: <code>splitter.config</code> (type, chunkSize, chunkOverlap, separator, language), <code>metadata</code>, <code>loader.config</code> (url, text, selector). Refresh every loader with <code>POST /api/v1/document-store/refresh/{selected.id}</code>.</p></div>}
                  {openLoader === loader.id && (
                    <div className="space-y-2 border-t p-3">
                      <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{chunkTotal} chunks · page {chunkPage} of {Math.max(1, Math.ceil(chunkTotal / 20))}</span><span className="flex gap-1"><Button disabled={busy || chunkPage <= 1} onClick={() => void run(() => loadChunks(loader.id, chunkPage - 1))} size="sm" type="button" variant="outline">Previous</Button><Button disabled={busy || chunkPage * 20 >= chunkTotal} onClick={() => void run(() => loadChunks(loader.id, chunkPage + 1))} size="sm" type="button" variant="outline">Next</Button><Button disabled={busy} onClick={() => startEditChunk()} size="sm" type="button"><Plus /> Add chunk</Button></span></div>
                      {editingChunk === "__new" && <ChunkEditor busy={busy} metadata={chunkMetadata} onCancel={() => setEditingChunk(null)} onMetadata={setChunkMetadata} onSave={saveChunk} onText={setChunkText} text={chunkText} />}
                      {chunks.map((chunk) => editingChunk === chunk.id
                        ? <ChunkEditor busy={busy} key={chunk.id} metadata={chunkMetadata} onCancel={() => setEditingChunk(null)} onMetadata={setChunkMetadata} onSave={saveChunk} onText={setChunkText} text={chunkText} />
                        : <div className="rounded-md bg-muted/40 p-3 text-xs" key={chunk.id}><div className="mb-1 flex items-center justify-between gap-2"><strong>Chunk {chunk.index + 1} · {chunk.text.length} characters</strong><span className="flex gap-1"><Button aria-label={`Edit chunk ${chunk.index + 1}`} disabled={busy} onClick={() => startEditChunk(chunk)} size="icon-xs" type="button" variant="ghost"><Pencil /></Button><Button aria-label={`Delete chunk ${chunk.index + 1}`} disabled={busy} onClick={() => removeChunk(chunk)} size="icon-xs" type="button" variant="ghost"><Trash2 /></Button></span></div><p className="whitespace-pre-wrap">{chunk.text}</p>{chunk.metadata && <p className="mt-1 font-mono text-[10px] text-muted-foreground">{JSON.stringify(chunk.metadata)}</p>}</div>)}
                    </div>
                  )}
                </div>
              ))}
              {!loaders.length && <p className="text-sm text-muted-foreground">Add a loader to make this store searchable.</p>}
            </Panel>

            <form className="space-y-3 rounded-lg border p-4" onSubmit={search}>
              <h3 className="flex items-center gap-2 font-semibold"><Search className="size-4" />Retrieval query</h3>
              <div className="grid gap-2 sm:grid-cols-[1fr_90px]"><Input aria-label="Search query" onChange={(event) => setQuery(event.target.value)} placeholder="Ask about your documents…" required value={query} /><Input aria-label="Top K" max={10} min={1} onChange={(event) => setTopK(Number(event.target.value))} title="Top K" type="number" value={topK} /></div>
              <Input aria-label="Metadata filter" className="font-mono text-xs" onChange={(event) => setFilterText(event.target.value)} placeholder='Optional metadata filter, e.g. {"team":"support"}' value={filterText} />
              <Button disabled={busy || !selected.chunkCount} type="submit"><Search /> Search</Button>
              {results.map((chunk) => <div className="rounded-md bg-muted/40 p-3 text-sm" key={`${chunk.documentId}-${chunk.index}`}><p className="mb-1 text-xs font-semibold">{chunk.name} · chunk {chunk.index + 1} · score {(chunk.score ?? 0).toFixed(3)}</p><p className="whitespace-pre-wrap">{chunk.text}</p>{chunk.metadata && <p className="mt-1 font-mono text-[10px] text-muted-foreground">{JSON.stringify(chunk.metadata)}</p>}</div>)}
            </form>

            <Panel actions={<div className="flex flex-wrap items-center gap-2 text-xs"><Input aria-label="From date" className="h-8 w-36" onChange={(event) => setHistoryFrom(event.target.value)} type="date" value={historyFrom} /><Input aria-label="To date" className="h-8 w-36" onChange={(event) => setHistoryTo(event.target.value)} type="date" value={historyTo} /><Button disabled={busy} onClick={() => void run(() => loadHistory(selected.id, historyFrom, historyTo))} size="sm" type="button" variant="outline">Filter</Button>{history.length > 0 && <Button disabled={busy} onClick={() => window.confirm("Delete the listed history entries?") && removeHistory(history.map((item) => item.id))} size="sm" type="button" variant="ghost">Clear listed</Button>}</div>} icon={<History className="size-4" />} title="Upsert history">
              {history.map((entry) => <div className="flex items-center gap-3 rounded-md border p-2 text-xs" key={entry.id}><span className="w-40 shrink-0 text-muted-foreground">{new Date(entry.at).toLocaleString()}</span><span className="min-w-0 flex-1 truncate">{entry.action} · {entry.documentName ?? "store"} · {countsText(entry.counts)}</span><Button aria-label="Delete history entry" disabled={busy} onClick={() => removeHistory([entry.id])} size="icon-xs" type="button" variant="ghost"><Trash2 /></Button></div>)}
              {!history.length && <p className="text-sm text-muted-foreground">No upserts in this range.</p>}
            </Panel>
          </> : <p className="rounded-lg border p-6 text-sm text-muted-foreground">Create a store to start adding knowledge.</p>}
        </section>
      </div>
    </main>
  );
}

function ChunkEditor({ text, metadata, busy, onText, onMetadata, onSave, onCancel }: { text: string; metadata: string; busy: boolean; onText: (value: string) => void; onMetadata: (value: string) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <div className="grid gap-2 rounded-md border border-primary/30 p-3">
      <Label className="text-xs" htmlFor="chunk-text">Chunk text</Label>
      <Textarea className="min-h-28 text-xs" id="chunk-text" maxLength={20_000} onChange={(event) => onText(event.target.value)} value={text} />
      <Label className="text-xs" htmlFor="chunk-metadata">Metadata (JSON)</Label>
      <Textarea className="min-h-14 font-mono text-xs" id="chunk-metadata" onChange={(event) => onMetadata(event.target.value)} value={metadata} />
      <div className="flex gap-2"><Button disabled={busy || !text.trim()} onClick={onSave} size="sm" type="button">Save chunk</Button><Button onClick={onCancel} size="sm" type="button" variant="outline">Cancel</Button></div>
    </div>
  );
}
