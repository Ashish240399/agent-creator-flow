"use client";

import { ArrowLeft, Plus, Trash2, Wrench } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Property = { name: string; type: "string" | "number" | "boolean" | "date"; description: string; required: boolean };
type Tool = {
  id: string; name: string; description: string; kind: "customHttp" | "mcp"; endpoint: string; headers: Record<string, string>;
  method?: "GET" | "POST"; properties?: Property[]; selectedTools?: string[];
  transport?: "streamableHttp" | "sse";
};
type Action = { name: string; description: string };
type Draft = Omit<Tool, "id">;
const blank: Draft = { name: "", description: "", kind: "customHttp", endpoint: "", headers: {}, method: "POST", properties: [], selectedTools: [], transport: "streamableHttp" };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

export function ToolManager() {
  const [tools, setTools] = useState<Tool[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [headersText, setHeadersText] = useState("{}");
  const [actions, setActions] = useState<Action[]>([]);
  const [testArgs, setTestArgs] = useState("{}");
  const [testAction, setTestAction] = useState("");
  const [testOutput, setTestOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => { const result = await requestJson("/api/tools", { cache: "no-store" }); setTools(result.tools); }, []);
  useEffect(() => { void refresh().catch((cause) => setError(cause.message)); }, [refresh]);
  const choose = (tool?: Tool) => {
    setSelectedId(tool?.id ?? null);
    setDraft(tool ? { name: tool.name, description: tool.description, kind: tool.kind, endpoint: tool.endpoint, headers: tool.headers, method: tool.method ?? "POST", properties: tool.properties ?? [], selectedTools: tool.selectedTools ?? [], transport: tool.transport ?? "streamableHttp" } : blank);
    setHeadersText(JSON.stringify(tool?.headers ?? {}, null, 2));
    setActions([]); setTestOutput(""); setTestAction(""); setError(""); setNotice("");
  };
  const patch = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(""); setNotice(""); try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); } finally { setBusy(false); } };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      let parsed: unknown;
      try { parsed = JSON.parse(headersText); } catch { throw new Error("Headers must be a JSON object"); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Headers must be a JSON object");
      const headers = parsed as Record<string, string>;
      const input = draft.kind === "mcp"
        ? { kind: "mcp", name: draft.name, description: draft.description, endpoint: draft.endpoint, transport: draft.transport ?? "streamableHttp", headers, selectedTools: draft.selectedTools ?? [] }
        : { kind: "customHttp", name: draft.name, description: draft.description, endpoint: draft.endpoint, headers, method: draft.method ?? "POST", properties: draft.properties ?? [] };
      const result = await requestJson(selectedId ? `/api/tools/${encodeURIComponent(selectedId)}` : "/api/tools", { method: selectedId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      await refresh(); choose(result.tool); setNotice("Tool saved.");
    });
  };

  const discover = () => {
    if (!selectedId) return;
    void run(async () => { const result = await requestJson(`/api/tools/${encodeURIComponent(selectedId)}/discover`); setActions(result.actions); setNotice(`${result.actions.length} MCP actions found. Select the actions this agent may call, then save.`); });
  };

  const test = (event: FormEvent) => {
    event.preventDefault(); if (!selectedId) return;
    void run(async () => {
      let args: unknown; try { args = JSON.parse(testArgs); } catch { throw new Error("Arguments must be valid JSON"); }
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Arguments must be a JSON object");
      const result = await requestJson(`/api/tools/${encodeURIComponent(selectedId)}/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ actionName: draft.kind === "mcp" ? testAction : undefined, arguments: args }) });
      setTestOutput(result.output);
    });
  };

  const remove = () => {
    if (!selectedId || !window.confirm("Delete this tool? Flows using it must be changed first.")) return;
    void run(async () => { await requestJson(`/api/tools/${encodeURIComponent(selectedId)}`, { method: "DELETE" }); choose(); await refresh(); });
  };

  const properties = draft.properties ?? [];
  return <main className="mx-auto max-w-6xl space-y-6 p-6 text-foreground">
    <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft className="size-4" /> Back to builder</Link>
    <div><h1 className="text-2xl font-semibold">Tools</h1><p className="text-sm text-muted-foreground">Create an HTTP tool or connect a remote MCP server, then enable it on an Agent or Tool node.</p></div>
    {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
    {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}
    <div className="grid gap-6 md:grid-cols-[250px_1fr]">
      <aside className="space-y-2"><Button className="w-full" onClick={() => choose()} type="button" variant="outline"><Plus /> New tool</Button>{tools.map((tool) => <button className={`w-full rounded-lg border p-3 text-left text-sm ${selectedId === tool.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`} key={tool.id} onClick={() => choose(tool)} type="button"><span className="flex items-center gap-2"><Wrench className="size-4" /><strong className="truncate">{tool.name}</strong></span><span className="text-xs text-muted-foreground">{tool.kind === "mcp" ? "Remote MCP" : "Custom HTTP"}</span></button>)}{!tools.length && <p className="text-sm text-muted-foreground">No tools yet.</p>}</aside>
      <section className="space-y-6">
        <form className="space-y-4 rounded-lg border p-5" onSubmit={save}>
          <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">{selectedId ? "Edit tool" : "New tool"}</h2>{selectedId && <Button onClick={remove} size="sm" type="button" variant="destructive"><Trash2 /> Delete</Button>}</div>
          <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="tool-kind">Type</Label><Select onValueChange={(value) => patch({ kind: value as Draft["kind"] })} value={draft.kind}><SelectTrigger id="tool-kind"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="customHttp">Custom HTTP tool</SelectItem><SelectItem value="mcp">Remote MCP server</SelectItem></SelectContent></Select></div><div><Label htmlFor="tool-name">Name</Label><Input id="tool-name" maxLength={60} onChange={(event) => patch({ name: event.target.value.replace(/[^a-z0-9_]/g, "") })} placeholder="lookup_order" required value={draft.name} /></div></div>
          <div><Label htmlFor="tool-description">Description for the model</Label><Textarea id="tool-description" maxLength={2000} onChange={(event) => patch({ description: event.target.value })} required value={draft.description} /></div>
          <div><Label htmlFor="tool-endpoint">HTTPS endpoint</Label><Input id="tool-endpoint" onChange={(event) => patch({ endpoint: event.target.value })} placeholder="https://api.example.com/tool" required type="url" value={draft.endpoint} /><p className="mt-1 text-xs text-muted-foreground">The hostname must also be listed in the server&apos;s OUTBOUND_ALLOWED_HOSTS.</p></div>
          <div><Label htmlFor="tool-headers">Headers as JSON</Label><Textarea className="font-mono text-xs" id="tool-headers" onChange={(event) => setHeadersText(event.target.value)} rows={3} value={headersText} /><p className="mt-1 text-xs text-muted-foreground">Header values must use a workspace variable, for example {"{\"Authorization\":\"{{ $vars.API_AUTH }}\"}"}.</p></div>
          {draft.kind === "mcp" && <div><Label htmlFor="mcp-transport">MCP transport</Label><Select onValueChange={(value) => patch({ transport: value as Draft["transport"] })} value={draft.transport ?? "streamableHttp"}><SelectTrigger id="mcp-transport"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="streamableHttp">Streamable HTTP</SelectItem><SelectItem value="sse">SSE</SelectItem></SelectContent></Select></div>}
          {draft.kind === "customHttp" ? <>
            <div><Label htmlFor="tool-method">Method</Label><Select onValueChange={(value) => patch({ method: value as Draft["method"] })} value={draft.method ?? "POST"}><SelectTrigger id="tool-method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="POST">POST JSON</SelectItem><SelectItem value="GET">GET query parameters</SelectItem></SelectContent></Select></div>
            <div className="space-y-2"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Input schema</h3><Button onClick={() => patch({ properties: [...properties, { name: "", type: "string", description: "", required: false }] })} size="sm" type="button" variant="outline"><Plus /> Add input</Button></div>{properties.map((property, index) => <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_120px_1fr_auto_auto]" key={index}><Input aria-label={`Input ${index + 1} name`} onChange={(event) => patch({ properties: properties.map((item, i) => i === index ? { ...item, name: event.target.value.replace(/[^A-Za-z0-9_]/g, "") } : item) })} placeholder="property" value={property.name} /><Select onValueChange={(value) => patch({ properties: properties.map((item, i) => i === index ? { ...item, type: value as Property["type"] } : item) })} value={property.type}><SelectTrigger aria-label={`Input ${index + 1} type`}><SelectValue /></SelectTrigger><SelectContent>{["string", "number", "boolean", "date"].map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select><Input aria-label={`Input ${index + 1} description`} onChange={(event) => patch({ properties: properties.map((item, i) => i === index ? { ...item, description: event.target.value } : item) })} placeholder="Description" value={property.description} /><label className="flex items-center gap-1 text-xs"><input checked={property.required} onChange={(event) => patch({ properties: properties.map((item, i) => i === index ? { ...item, required: event.target.checked } : item) })} type="checkbox" />Required</label><Button aria-label={`Remove input ${index + 1}`} onClick={() => patch({ properties: properties.filter((_, i) => i !== index) })} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button></div>)}</div>
          </> : <div className="space-y-2"><Button disabled={!selectedId || busy} onClick={discover} type="button" variant="outline">Discover MCP actions</Button><p className="text-xs text-muted-foreground">Save the server first, then discover and select allowed actions.</p>{actions.map((action) => <label className="flex items-center gap-2 rounded-md border p-2 text-sm" key={action.name}><input checked={(draft.selectedTools ?? []).includes(action.name)} onChange={(event) => patch({ selectedTools: event.target.checked ? [...(draft.selectedTools ?? []), action.name] : (draft.selectedTools ?? []).filter((name) => name !== action.name) })} type="checkbox" /><span><strong>{action.name}</strong><small className="ml-2 text-muted-foreground">{action.description}</small></span></label>)}{!actions.length && Boolean(draft.selectedTools?.length) && <p className="text-xs text-muted-foreground">{draft.selectedTools?.length} actions enabled. Discover to change the selection.</p>}</div>}
          <Button disabled={busy} type="submit">{busy ? "Saving…" : "Save tool"}</Button>
        </form>
        {selectedId && <form className="space-y-3 rounded-lg border p-5" onSubmit={test}><h3 className="font-semibold">Test call</h3>{draft.kind === "mcp" && <div><Label htmlFor="test-action">Action</Label><Select onValueChange={(value) => setTestAction(String(value ?? ""))} value={testAction || null}><SelectTrigger id="test-action"><SelectValue placeholder="Choose an enabled action" /></SelectTrigger><SelectContent>{(draft.selectedTools ?? []).map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent></Select></div>}<Label htmlFor="test-args">Arguments JSON</Label><Textarea className="font-mono text-xs" id="test-args" onChange={(event) => setTestArgs(event.target.value)} value={testArgs} /><Button disabled={busy || draft.kind === "mcp" && !testAction} type="submit">Run test</Button>{testOutput && <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{testOutput}</pre>}</form>}
      </section>
    </div>
  </main>;
}
