"use client";

import { Check, Copy, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_FLOW_CONFIG, normalizeOrigin, OVERRIDABLE_PARAMS, type FlowConfig } from "@/lib/agentflow/flow-config";

type ApiKey = { id: string; name: string; prefix: string };
type NodeSummary = { id: string; label: string; nodeType: string };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  flowId: string;
  flowName: string;
  nodes: NodeSummary[];
  stateKeys: string[];
  variables: string[];
  onSaved: (config: FlowConfig) => void;
};

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "The request failed");
  return body;
}

function Row({ title, detail, children }: { title: string; detail?: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 rounded-lg border p-3"><div className="grid gap-0.5"><span className="text-sm font-medium">{title}</span>{detail && <span className="text-xs text-muted-foreground">{detail}</span>}</div>{children}</div>;
}

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 pr-12 font-mono text-[11px] leading-relaxed">{code}</pre>
      <Button aria-label="Copy code" className="absolute top-2 right-2" onClick={() => { void navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }} size="icon-sm" type="button" variant="ghost">{copied ? <Check /> : <Copy />}</Button>
    </div>
  );
}

/** Flow Configuration (PRD 11.2): access, limits, overrides, chat options and copy-ready API snippets. */
export function FlowConfigDialog({ open, onOpenChange, flowId, flowName, nodes, stateKeys, variables, onSaved }: Props) {
  const [config, setConfig] = useState<FlowConfig>(DEFAULT_FLOW_CONFIG);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [domainsText, setDomainsText] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [codeTab, setCodeTab] = useState<"curl" | "javascript" | "python">("curl");
  const [showOverrides, setShowOverrides] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true); setError(""); setSaved(false);
    void Promise.all([
      requestJson(`/api/flows/${encodeURIComponent(flowId)}/config`, { cache: "no-store" }),
      requestJson("/api/apikeys", { cache: "no-store" }),
    ]).then(([configResult, keyResult]) => {
      setConfig(configResult.config);
      setDomainsText(configResult.config.allowedDomains.join("\n"));
      setKeys(keyResult.keys);
    }).catch((cause) => setError(cause.message)).finally(() => setLoading(false));
  }, [open, flowId]);

  const patch = (change: Partial<FlowConfig>) => { setConfig((current) => ({ ...current, ...change })); setSaved(false); };
  const overrides = config.overrides;
  const setOverrides = (change: Partial<FlowConfig["overrides"]>) => patch({ overrides: { ...overrides, ...change } });
  const paramAllowed = (nodeId: string, param: string) => overrides.nodeParams.some((rule) => rule.nodeId === nodeId && rule.param === param);
  const toggleParam = (nodeId: string, param: string, checked: boolean) => setOverrides({
    nodeParams: checked ? [...overrides.nodeParams, { nodeId, param }] : overrides.nodeParams.filter((rule) => !(rule.nodeId === nodeId && rule.param === param)),
  });

  const save = () => {
    const domains = domainsText.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
    const invalid = domains.filter((domain) => !normalizeOrigin(domain));
    if (invalid.length) { setError(`Not a valid domain: ${invalid.join(", ")}`); return; }
    setBusy(true); setError("");
    void requestJson(`/api/flows/${encodeURIComponent(flowId)}/config`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...config, allowedDomains: domains.map((domain) => normalizeOrigin(domain)) }) })
      .then((result) => { setConfig(result.config); setDomainsText(result.config.allowedDomains.join("\n")); setSaved(true); onSaved(result.config); })
      .catch((cause) => setError(cause.message))
      .finally(() => setBusy(false));
  };

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const endpoint = `${origin}/api/v1/prediction/${flowId}`;
  const keyName = keys.find((key) => key.id === config.apiKeyId)?.name;
  const overrideExample = useMemo(() => {
    const example: Record<string, unknown> = { sessionId: "user-123" };
    if (overrides.enabled && overrides.vars.length) example.vars = Object.fromEntries(overrides.vars.map((name) => [name, "value"]));
    if (overrides.enabled && overrides.startState && stateKeys.length) example.startState = Object.fromEntries(stateKeys.map((key) => [key, "value"]));
    if (overrides.enabled) for (const rule of overrides.nodeParams) example[rule.param] = { ...(example[rule.param] as object ?? {}), [rule.nodeId]: "value" };
    return example;
  }, [overrides, stateKeys]);
  const body = { question: "Hello", ...(showOverrides ? { overrideConfig: overrideExample } : {}) };
  const auth = config.apiKeyId ? `Bearer <your ${keyName ?? "API"} key>` : "";
  const snippets = {
    curl: `curl ${endpoint} \\\n  -X POST \\\n  -H "Content-Type: application/json" \\\n${auth ? `  -H "Authorization: ${auth}" \\\n` : ""}  -d '${JSON.stringify(body)}'`,
    javascript: `const response = await fetch("${endpoint}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",${auth ? `\n    Authorization: "${auth}",` : ""}\n  },\n  body: JSON.stringify(${JSON.stringify(body, null, 2).replace(/\n/g, "\n  ")}),\n});\nconst result = await response.json();\nconsole.log(result.text);`,
    python: `import requests\n\nresponse = requests.post(\n    "${endpoint}",\n    headers={${auth ? `"Authorization": "${auth}"` : ""}},\n    json=${JSON.stringify(body, null, 4).replace(/\n/g, "\n    ").replace(/true/g, "True").replace(/false/g, "False")},\n)\nprint(response.json()["text"])`,
  };
  const overridableNodes = nodes.filter((node) => OVERRIDABLE_PARAMS[node.nodeType]?.length);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Configuration</DialogTitle>
          <DialogDescription>{flowName}: who can call this flow, how often, and what callers may change.</DialogDescription>
        </DialogHeader>
        {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive" role="alert">{error}</p>}
        {loading ? <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Loading</div> : (
          <Tabs defaultValue="security">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="security">Security</TabsTrigger>
              <TabsTrigger value="overrides">Overrides</TabsTrigger>
              <TabsTrigger value="chat">Chat</TabsTrigger>
              <TabsTrigger value="api">Use in your app</TabsTrigger>
            </TabsList>

            <TabsContent className="mt-4 grid gap-3" value="security">
              <div className="grid gap-2">
                <Label htmlFor="config-key">API key</Label>
                <Select onValueChange={(value) => patch({ apiKeyId: value === "__none" ? undefined : String(value) })} value={config.apiKeyId ?? "__none"}>
                  <SelectTrigger className="w-full" id="config-key"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="__none">No key</SelectItem>{keys.map((key) => <SelectItem key={key.id} value={key.id}>{key.name} ({key.prefix}…)</SelectItem>)}</SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">With a key, callers must send <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>. Create keys in <a className="text-primary underline" href="/workspace/resources?tab=apikeys">API keys</a>. A widget on a public page can&apos;t keep a key secret, so protect it with allowed domains instead.</p>
              </div>
              {!config.apiKeyId && <Row detail="Without a key, outside apps and widgets can only call this flow when it is public. Your own test chat always works." title="Make public"><Switch checked={config.isPublic} onCheckedChange={(checked) => patch({ isPublic: checked })} /></Row>}
              <div className="grid gap-2">
                <Label htmlFor="config-domains">Allowed domains</Label>
                <Textarea className="min-h-20 font-mono text-xs" id="config-domains" onChange={(event) => { setDomainsText(event.target.value); setSaved(false); }} placeholder={"https://www.example.com\nhttps://app.example.com"} value={domainsText} />
                <p className="text-xs text-muted-foreground">One per line. When set, browser requests from any other site are refused with 403. Leave empty to allow all sites.</p>
                <Input aria-label="Message for refused domains" maxLength={500} onChange={(event) => patch({ allowedDomainsMessage: event.target.value })} placeholder="Message shown to refused sites (optional)" value={config.allowedDomainsMessage} />
              </div>
              <Row detail="Per caller IP address. Your own test chat is not limited." title="Rate limit"><Switch checked={config.rateLimit.enabled} onCheckedChange={(checked) => patch({ rateLimit: { ...config.rateLimit, enabled: checked } })} /></Row>
              {config.rateLimit.enabled && (
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr]">
                  <div className="grid gap-1"><Label htmlFor="config-limit">Messages</Label><Input id="config-limit" min={1} onChange={(event) => patch({ rateLimit: { ...config.rateLimit, limit: Number(event.target.value) } })} type="number" value={config.rateLimit.limit} /></div>
                  <div className="grid gap-1"><Label htmlFor="config-window">Per seconds</Label><Input id="config-window" min={1} onChange={(event) => patch({ rateLimit: { ...config.rateLimit, windowSeconds: Number(event.target.value) } })} type="number" value={config.rateLimit.windowSeconds} /></div>
                  <div className="grid gap-1"><Label htmlFor="config-limit-message">Message when limited</Label><Input id="config-limit-message" maxLength={500} onChange={(event) => patch({ rateLimit: { ...config.rateLimit, message: event.target.value } })} placeholder="Too many requests" value={config.rateLimit.message} /></div>
                </div>
              )}
            </TabsContent>

            <TabsContent className="mt-4 grid gap-3" value="overrides">
              <Row detail="Off by default. Callers send overrideConfig; anything not allowed below is ignored. sessionId is always accepted." title="Allow overrides"><Switch checked={overrides.enabled} onCheckedChange={(checked) => setOverrides({ enabled: checked })} /></Row>
              {overrides.enabled && <>
                <Row detail={stateKeys.length ? `Keys: ${stateKeys.join(", ")}` : "Declare flow state keys on the Start node first."} title="Start state"><Switch checked={overrides.startState} disabled={!stateKeys.length} onCheckedChange={(checked) => setOverrides({ startState: checked })} /></Row>
                <div className="grid gap-2 rounded-lg border p-3">
                  <span className="text-sm font-medium">Workspace variables</span>
                  {variables.length ? <div className="flex flex-wrap gap-3">{variables.map((name) => <label className="flex items-center gap-1.5 text-xs" key={name}><input checked={overrides.vars.includes(name)} onChange={(event) => setOverrides({ vars: event.target.checked ? [...overrides.vars, name] : overrides.vars.filter((item) => item !== name) })} type="checkbox" /><code className="font-mono">{name}</code></label>)}</div> : <p className="text-xs text-muted-foreground">No workspace variables yet.</p>}
                </div>
                <div className="grid gap-2 rounded-lg border p-3">
                  <span className="text-sm font-medium">Node parameters</span>
                  {overridableNodes.length ? overridableNodes.map((node) => (
                    <div className="grid gap-1" key={node.id}>
                      <span className="text-xs font-semibold">{node.label} <code className="font-mono font-normal text-muted-foreground">{node.id}</code></span>
                      <div className="flex flex-wrap gap-3">{OVERRIDABLE_PARAMS[node.nodeType].map((item) => <label className="flex items-center gap-1.5 text-xs" key={item.param}><input checked={paramAllowed(node.id, item.param)} onChange={(event) => toggleParam(node.id, item.param, event.target.checked)} type="checkbox" />{item.label} <code className="font-mono text-muted-foreground">{item.param}</code></label>)}</div>
                    </div>
                  )) : <p className="text-xs text-muted-foreground">No nodes with overridable parameters.</p>}
                </div>
              </>}
            </TabsContent>

            <TabsContent className="mt-4 grid gap-3" value="chat">
              <div className="grid gap-2">
                <span className="text-sm font-medium">Starter prompts</span>
                {config.starterPrompts.map((prompt, index) => (
                  <div className="flex gap-2" key={index}><Input aria-label={`Starter prompt ${index + 1}`} maxLength={200} onChange={(event) => patch({ starterPrompts: config.starterPrompts.map((item, i) => (i === index ? event.target.value : item)) })} value={prompt} /><Button aria-label={`Remove starter prompt ${index + 1}`} onClick={() => patch({ starterPrompts: config.starterPrompts.filter((_, i) => i !== index) })} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button></div>
                ))}
                <Button className="justify-self-start" disabled={config.starterPrompts.length >= 10} onClick={() => patch({ starterPrompts: [...config.starterPrompts, ""] })} size="sm" type="button" variant="outline"><Plus /> Add prompt</Button>
                <p className="text-xs text-muted-foreground">Suggestions shown before the first message, in the test chat and the agentstudio widget.</p>
              </div>
              <Row detail="Thumbs up or down on each answer, saved with the message." title="Chat feedback"><Switch checked={config.chatFeedback} onCheckedChange={(checked) => patch({ chatFeedback: checked })} /></Row>
            </TabsContent>

            <TabsContent className="mt-4 grid gap-3" value="api">
              <p className="text-xs text-muted-foreground">
                {config.apiKeyId ? `Requires the ${keyName ?? "assigned"} key.` : config.isPublic ? "Public: no key needed." : "Private: assign an API key or make the flow public in Security before outside apps can call it."} Add <code className="font-mono">&quot;streaming&quot;: true</code> for server-sent events.
              </p>
              <div className="flex items-center gap-2">
                {(["curl", "javascript", "python"] as const).map((tab) => <Button key={tab} onClick={() => setCodeTab(tab)} size="sm" type="button" variant={codeTab === tab ? "secondary" : "ghost"}>{tab === "curl" ? "cURL" : tab === "javascript" ? "JavaScript" : "Python"}</Button>)}
                <label className="ml-auto flex items-center gap-1.5 text-xs"><input checked={showOverrides} onChange={(event) => setShowOverrides(event.target.checked)} type="checkbox" />Show override config</label>
              </div>
              <CodeBlock code={snippets[codeTab]} />
              {showOverrides && !overrides.enabled && <p className="text-xs text-muted-foreground">Overrides are off, so only <code className="font-mono">sessionId</code> takes effect. Allow more in the Overrides tab.</p>}
            </TabsContent>
          </Tabs>
        )}
        <div className="flex items-center justify-end gap-2 border-t pt-3">
          {saved && <span className="mr-auto flex items-center gap-1 text-xs text-emerald-600"><Check className="size-3.5" />Saved</span>}
          <Button onClick={() => onOpenChange(false)} type="button" variant="outline">Close</Button>
          <Button disabled={busy || loading} onClick={save} type="button">{busy ? <LoaderCircle className="animate-spin" /> : null}Save configuration</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
