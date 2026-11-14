"use client";

import { ArrowLeft, Bot, ExternalLink, LoaderCircle, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import Script from "next/script";
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "@/components/flow-nodes";
import { NodeSettings } from "@/components/node-settings";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ASSISTANT_AGENT_ID, assistantAgentConfig, assistantFlowData, defaultAssistantConfig } from "@/lib/agentflow/assistant";
import type { FlowConfig } from "@/lib/agentflow/flow-config";
import { collectFlowIssues } from "@/lib/agentflow/nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { cn } from "@/lib/utils";

type FlowSummary = { id: string; name: string; kind?: "agentflow" | "assistant"; description?: string; flowData?: FlowDefinition; updatedAt?: string };
type Workspace = {
  credentials: { id: string; name: string; provider: string }[];
  variables: string[];
  stores: { id: string; name: string; chunkCount: number }[];
  tools: { id: string; name: string; kind: "customHttp" | "mcp" | "javascript"; selectedTools?: string[] }[];
  serverModelKeys: boolean;
};
type Draft = { id: string | null; name: string; description: string; config: Record<string, unknown>; starterPrompts: string[] };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.message || body.error || "Request failed"), { status: response.status });
  return body;
}

function blankDraft(credentials: Workspace["credentials"]): Draft {
  return { id: null, name: "New assistant", description: "", config: defaultAssistantConfig(credentials.find((item) => item.provider === "openai")?.id), starterPrompts: [] };
}

/** Assistant builder (PRD 5.1): a form for a single Agent with instructions, a model, knowledge and tools. */
export function AssistantBuilder() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [assistants, setAssistants] = useState<FlowSummary[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [canvasOnly, setCanvasOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [chatVersion, setChatVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const session = await requestJson("/api/auth/me");
      const [flows, credentials, variables, stores, tools] = await Promise.all([
        requestJson("/api/flows"),
        requestJson("/api/credentials"),
        requestJson("/api/variables"),
        requestJson("/api/document-stores"),
        requestJson("/api/tools"),
      ]);
      const next: Workspace = {
        credentials: credentials.credentials,
        variables: (variables.variables as { name: string }[]).map((item) => item.name),
        stores: stores.stores,
        tools: tools.tools,
        serverModelKeys: session.serverModelKeys === true,
      };
      setWorkspace(next);
      const list = (flows.flows as FlowSummary[]).filter((flow) => flow.kind === "assistant");
      setAssistants(list);
      setDraft((current) => current ?? blankDraft(next.credentials));
    } catch (cause) {
      if ((cause as { status?: number }).status === 401) setSignedOut(true);
      else setError(cause instanceof Error ? cause.message : "Could not load your workspace.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const open = async (summary: FlowSummary) => {
    setError(""); setNotice("");
    try {
      const [{ flow }, { config }] = await Promise.all([
        requestJson(`/api/flows/${encodeURIComponent(summary.id)}`),
        requestJson(`/api/flows/${encodeURIComponent(summary.id)}/config`),
      ]);
      const agent = assistantAgentConfig(flow.flowData);
      setCanvasOnly(!agent);
      setDraft({ id: flow.id, name: flow.name, description: flow.description ?? "", config: agent?.config ?? {}, starterPrompts: (config as FlowConfig).starterPrompts ?? [] });
      setChatVersion((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the assistant.");
    }
  };

  // Open an assistant from a link such as /workspace/assistants?id=... (used by the Flows screen), once.
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (openedFromLink.current || !assistants.length) return;
    openedFromLink.current = true;
    const requested = new URLSearchParams(window.location.search).get("id");
    const summary = assistants.find((item) => item.id === requested);
    if (summary) void open(summary);
    // open is recreated every render; this runs once, when the list first arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistants]);

  const startNew = () => {
    if (!workspace) return;
    setCanvasOnly(false);
    setDraft(blankDraft(workspace.credentials));
    setError(""); setNotice("");
  };

  const flowData = useMemo(() => (draft ? assistantFlowData(draft.config, draft.name) : null), [draft]);
  const issues = useMemo(
    () => (flowData && workspace ? collectFlowIssues(flowData, { requireCredentials: !workspace.serverModelKeys }).filter((issue) => issue.severity === "error") : []),
    [flowData, workspace],
  );

  const agentNode: CanvasNode | null = draft ? { id: ASSISTANT_AGENT_ID, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { nodeType: "agent", label: draft.name, config: draft.config } } : null;

  const save = async () => {
    if (!draft || !flowData) return;
    if (issues.length) { setError(issues[0].message); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const body = JSON.stringify({ name: draft.name.trim() || "Assistant", description: draft.description, kind: "assistant", flowData });
      const { flow } = await requestJson(draft.id ? `/api/flows/${encodeURIComponent(draft.id)}` : "/api/flows", { method: draft.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body });
      // Starter prompts live in the flow configuration; keep everything else as it is.
      const { config } = await requestJson(`/api/flows/${encodeURIComponent(flow.id)}/config`);
      const prompts = draft.starterPrompts.map((item) => item.trim()).filter(Boolean);
      await requestJson(`/api/flows/${encodeURIComponent(flow.id)}/config`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...config, starterPrompts: prompts }) });
      setDraft({ ...draft, id: flow.id, starterPrompts: prompts });
      setAssistants((current) => [flow, ...current.filter((item) => item.id !== flow.id)]);
      setChatVersion((value) => value + 1);
      setNotice("Assistant saved. Try it in the chat.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the assistant.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft?.id || !window.confirm(`Delete ${draft.name}? Its API settings are deleted too.`)) return;
    setBusy(true);
    try {
      await requestJson(`/api/flows/${encodeURIComponent(draft.id)}`, { method: "DELETE" });
      setAssistants((current) => current.filter((item) => item.id !== draft.id));
      startNew();
      setNotice("Assistant deleted.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the assistant.");
    } finally {
      setBusy(false);
    }
  };

  const updateConfig = (key: string, value: unknown) => setDraft((current) => (current ? { ...current, config: { ...current.config, [key]: value } } : current));

  if (signedOut) {
    return (
      <main className="grid min-h-dvh place-items-center bg-background p-6 text-center text-foreground">
        <div className="max-w-sm"><h1 className="text-lg font-semibold">Sign in to build assistants</h1><p className="mt-2 text-sm text-muted-foreground">Open the builder and sign in, then come back.</p><Button className="mt-4" nativeButton={false} render={<Link href="/" />}>Go to the builder</Button></div>
      </main>
    );
  }

  return (
    <main className="mx-auto grid max-w-7xl gap-5 px-4 py-6 text-foreground sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/"><ArrowLeft className="size-4" /> Back to builder</Link>
        <ThemeToggle />
      </div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Assistants</h1>
        <p className="mt-1 text-sm text-muted-foreground">Make a single agent from a form: instructions, a model, knowledge and tools. Each assistant is a flow, so the API, widget, MCP server and Executions work the same. Open it on the canvas when you need more steps.</p>
      </div>
      {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}

      {loading || !workspace || !draft ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" /> Loading</div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,420px)]">
          <aside className="grid content-start gap-2">
            <Button onClick={startNew} type="button" variant="outline"><Plus aria-hidden="true" /> New assistant</Button>
            {assistants.map((item) => (
              <button className={cn("grid gap-0.5 rounded-lg border p-3 text-left text-sm hover:bg-muted", draft.id === item.id && "border-primary bg-primary/5")} key={item.id} onClick={() => void open(item)} type="button">
                <span className="flex items-center gap-2 font-medium"><Bot aria-hidden="true" className="size-4 shrink-0 text-primary" /><span className="truncate">{item.name}</span></span>
                {item.description && <span className="line-clamp-2 text-xs text-muted-foreground">{item.description}</span>}
              </button>
            ))}
            {!assistants.length && <p className="text-sm text-muted-foreground">No assistants yet.</p>}
          </aside>

          <section aria-label="Assistant settings" className="grid min-w-0 content-start gap-0 rounded-xl border bg-card py-4">
            <div className="flex items-center justify-between gap-2 px-4 pb-4">
              <h2 className="text-base font-semibold">{draft.id ? "Edit assistant" : "New assistant"}</h2>
              <div className="flex gap-2">
                {draft.id && <Button nativeButton={false} render={<Link href={`/?flowId=${encodeURIComponent(draft.id)}`} />} size="sm" variant="ghost"><ExternalLink aria-hidden="true" /> Open on canvas</Button>}
                {draft.id && <Button aria-label="Delete assistant" disabled={busy} onClick={() => void remove()} size="icon-sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>}
              </div>
            </div>
            {canvasOnly ? (
              <div className="mx-4 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-sm">
                This assistant now has more steps than one Agent, so it can only be edited on the canvas.
              </div>
            ) : (
              <>
                <div className="grid gap-2 px-4 pb-4">
                  <Label htmlFor="assistant-name">Name</Label>
                  <Input id="assistant-name" maxLength={80} onChange={(event) => setDraft({ ...draft, name: event.target.value })} value={draft.name} />
                </div>
                <div className="grid gap-2 px-4 pb-4">
                  <Label htmlFor="assistant-description">Description</Label>
                  <Textarea className="min-h-14" id="assistant-description" maxLength={500} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="What this assistant is for (shown in your list)" value={draft.description} />
                </div>
                {agentNode && (
                  <NodeSettings
                    credentials={workspace.credentials}
                    documentStores={workspace.stores}
                    flows={[]}
                    key={draft.id ?? "new"}
                    node={agentNode}
                    onConfigChange={updateConfig}
                    onRemapSourceHandles={() => undefined}
                    serverModelKeys={workspace.serverModelKeys}
                    stateKeys={[]}
                    tools={workspace.tools}
                    upstream={[]}
                    workspaceVariables={workspace.variables}
                  />
                )}
                <p className="mx-4 mt-2 mb-3 border-t pt-4 text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">CONVERSATION STARTERS</p>
                <div className="grid gap-2 px-4 pb-4">
                  {draft.starterPrompts.map((prompt, index) => (
                    <div className="flex gap-2" key={index}>
                      <Input aria-label={`Conversation starter ${index + 1}`} maxLength={200} onChange={(event) => setDraft({ ...draft, starterPrompts: draft.starterPrompts.map((item, i) => (i === index ? event.target.value : item)) })} value={prompt} />
                      <Button aria-label={`Remove conversation starter ${index + 1}`} onClick={() => setDraft({ ...draft, starterPrompts: draft.starterPrompts.filter((_, i) => i !== index) })} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button>
                    </div>
                  ))}
                  <Button className="justify-self-start" disabled={draft.starterPrompts.length >= 10} onClick={() => setDraft({ ...draft, starterPrompts: [...draft.starterPrompts, ""] })} size="sm" type="button" variant="outline"><Plus /> Add a starter</Button>
                </div>
                {issues.length > 0 && <ul className="mx-4 mb-3 grid gap-1 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">{issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>}
                <div className="px-4">
                  <Button disabled={busy} onClick={() => void save()} type="button">{busy ? <LoaderCircle className="animate-spin" /> : <Save aria-hidden="true" />} Save assistant</Button>
                </div>
              </>
            )}
          </section>

          <section aria-label="Try the assistant" className="flex min-h-[560px] flex-col gap-2 lg:sticky lg:top-6 lg:h-[calc(100dvh-3rem)]">
            <p className="text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">TRY IT</p>
            {draft.id ? (
              createElement("agentstudio-chatbot", { key: `${draft.id}-${chatVersion}`, "flow-id": draft.id, mode: "full", style: { flex: 1, minHeight: 0 } })
            ) : (
              <div className="grid flex-1 place-items-center rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Save the assistant to chat with it here.</div>
            )}
          </section>
        </div>
      )}
      <Script src="/agentstudio.js" strategy="afterInteractive" />
    </main>
  );
}
