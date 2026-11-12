"use client";

import { ArrowLeft, FileText, Plus, Search, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Store = { id: string; name: string; description: string; chunkCount: number; semantic: boolean; credentialId?: string };
type Credential = { id: string; name: string; provider: string };
type Document = { id: string; name: string; chunkCount: number; size: number };
type Chunk = { documentId: string; name: string; index: number; text: string; score: number };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "The request failed");
  return body;
}

export function DocumentStoreManager() {
  const [stores, setStores] = useState<Store[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [results, setResults] = useState<Chunk[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [semantic, setSemantic] = useState(true);
  const [credentialId, setCredentialId] = useState("");
  const [query, setQuery] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [chunkSize, setChunkSize] = useState(1200);
  const [chunkOverlap, setChunkOverlap] = useState(180);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const result = await requestJson("/api/document-stores", { cache: "no-store" });
    setStores(result.stores);
    setSelectedId((current) => current && result.stores.some((store: Store) => store.id === current) ? current : result.stores[0]?.id ?? null);
  }, []);

  useEffect(() => { void refresh().catch((cause) => setError(cause.message)); }, [refresh]);
  useEffect(() => { void requestJson("/api/credentials", { cache: "no-store" }).then((result) => setCredentials(result.credentials)).catch((cause) => setError(cause.message)); }, []);
  useEffect(() => {
    if (!selectedId) { setDocuments([]); setResults([]); return; }
    void requestJson(`/api/document-stores/${encodeURIComponent(selectedId)}/documents`, { cache: "no-store" })
      .then((result) => setDocuments(result.documents)).catch((cause) => setError(cause.message));
    setResults([]);
  }, [selectedId]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); }
    finally { setBusy(false); }
  };

  const createStore = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await requestJson("/api/document-stores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description, semantic, ...(credentialId ? { credentialId } : {}) }) });
      await refresh(); setSelectedId(result.store.id); setName(""); setDescription(""); setNotice("Document store created.");
    });
  };

  const upload = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId || !file) return;
    void run(async () => {
      const data = new FormData(); data.set("file", file); data.set("chunkSize", String(chunkSize)); data.set("chunkOverlap", String(chunkOverlap));
      await requestJson(`/api/document-stores/${encodeURIComponent(selectedId)}/documents`, { method: "POST", body: data });
      const result = await requestJson(`/api/document-stores/${encodeURIComponent(selectedId)}/documents`);
      setDocuments(result.documents); setFile(null); await refresh(); setNotice("Document processed and ready for retrieval.");
      const input = document.getElementById("store-file") as HTMLInputElement | null; if (input) input.value = "";
    });
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId) return;
    void run(async () => {
      const result = await requestJson(`/api/document-stores/${encodeURIComponent(selectedId)}/search`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, topK: 5 }) });
      setResults(result.chunks);
    });
  };

  const removeDocument = (documentId: string) => {
    if (!selectedId || !window.confirm("Delete this document and its chunks?")) return;
    void run(async () => {
      await requestJson(`/api/document-stores/${encodeURIComponent(selectedId)}/documents/${encodeURIComponent(documentId)}`, { method: "DELETE" });
      setDocuments((current) => current.filter((item) => item.id !== documentId)); setResults([]); await refresh();
    });
  };

  const removeStore = () => {
    if (!selectedId || !window.confirm("Delete this document store and all its documents?")) return;
    void run(async () => { await requestJson(`/api/document-stores/${encodeURIComponent(selectedId)}`, { method: "DELETE" }); await refresh(); });
  };

  const selected = stores.find((store) => store.id === selectedId);
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6 text-foreground">
      <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft className="size-4" /> Back to builder</Link>
      <div><h1 className="text-2xl font-semibold">Document stores</h1><p className="text-sm text-muted-foreground">Upload a small document, then attach its store to an Agent or Retriever node.</p></div>
      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}
      <div className="grid gap-6 md:grid-cols-[250px_1fr]">
        <aside className="space-y-5">
          <div className="space-y-2"><h2 className="text-sm font-semibold">Your stores</h2>{stores.map((store) => <button key={store.id} onClick={() => setSelectedId(store.id)} type="button" className={`w-full rounded-lg border p-3 text-left text-sm ${selectedId === store.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`}><strong className="block truncate">{store.name}</strong><span className="text-xs text-muted-foreground">{store.chunkCount} chunks</span></button>)}{!stores.length && <p className="text-sm text-muted-foreground">No document stores yet.</p>}</div>
          <form className="space-y-3 rounded-lg border p-3" onSubmit={createStore}><h2 className="text-sm font-semibold">New store</h2><Label htmlFor="store-name">Name</Label><Input id="store-name" maxLength={100} onChange={(event) => setName(event.target.value)} required value={name} /><Label htmlFor="store-description">Description</Label><Textarea id="store-description" maxLength={2000} onChange={(event) => setDescription(event.target.value)} value={description} /><label className="flex items-center gap-2 text-xs"><input checked={semantic} onChange={(event) => setSemantic(event.target.checked)} type="checkbox" />Semantic search with OpenAI embeddings</label>{semantic && <><Label htmlFor="store-credential">Embedding credential</Label><Select onValueChange={(value) => setCredentialId(value === "__server" ? "" : String(value ?? ""))} value={credentialId || "__server"}><SelectTrigger id="store-credential"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__server">Server default</SelectItem>{credentials.filter((item) => item.provider === "openai").map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">Requires an OpenAI key and Atlas Vector Search; text ranking is used until the index is ready.</p></>}<Button disabled={busy} type="submit"><Plus /> Create store</Button></form>
        </aside>
        <section className="space-y-6">
          {selected ? <>
            <div className="flex items-start justify-between gap-4"><div><h2 className="text-xl font-semibold">{selected.name}</h2><p className="text-sm text-muted-foreground">{selected.description || "No description"}</p></div><Button disabled={busy} onClick={removeStore} size="sm" type="button" variant="destructive"><Trash2 /> Delete store</Button></div>
            <form className="space-y-3 rounded-lg border p-4" onSubmit={upload}><h3 className="font-semibold">Add a document</h3><p className="text-xs text-muted-foreground">PDF, DOCX, TXT, MD, CSV, JSON, or HTML. Maximum 5 MB and 500 chunks per file.</p><Label htmlFor="store-file">File</Label><Input accept=".pdf,.docx,.txt,.md,.csv,.json,.html,.htm" id="store-file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required type="file" /><div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="chunk-size">Chunk size</Label><Input id="chunk-size" max={4000} min={100} onChange={(event) => setChunkSize(Number(event.target.value))} type="number" value={chunkSize} /></div><div><Label htmlFor="chunk-overlap">Overlap</Label><Input id="chunk-overlap" max={chunkSize - 1} min={0} onChange={(event) => setChunkOverlap(Number(event.target.value))} type="number" value={chunkOverlap} /></div></div><Button disabled={busy || !file} type="submit"><Upload /> {busy ? "Processing…" : "Upload and process"}</Button></form>
            <div className="space-y-2"><h3 className="font-semibold">Documents</h3>{documents.map((item) => <div className="flex items-center gap-3 rounded-lg border p-3 text-sm" key={item.id}><FileText className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{item.name}</span><span className="text-xs text-muted-foreground">{item.chunkCount} chunks</span><Button aria-label={`Delete ${item.name}`} disabled={busy} onClick={() => removeDocument(item.id)} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button></div>)}{!documents.length && <p className="text-sm text-muted-foreground">Upload a document to make this store searchable.</p>}</div>
            <form className="space-y-3 rounded-lg border p-4" onSubmit={search}><h3 className="font-semibold">Test retrieval</h3><div className="flex gap-2"><Input aria-label="Search query" onChange={(event) => setQuery(event.target.value)} placeholder="Ask about your documents…" required value={query} /><Button disabled={busy || !documents.length} type="submit"><Search /> Search</Button></div>{results.map((chunk) => <div className="rounded-md bg-muted/40 p-3 text-sm" key={`${chunk.documentId}-${chunk.index}`}><p className="mb-1 text-xs font-semibold">{chunk.name} · chunk {chunk.index + 1} · score {chunk.score.toFixed(2)}</p><p className="whitespace-pre-wrap">{chunk.text}</p></div>)}</form>
          </> : <p className="rounded-lg border p-6 text-sm text-muted-foreground">Create a store to start adding knowledge.</p>}
        </section>
      </div>
    </main>
  );
}
