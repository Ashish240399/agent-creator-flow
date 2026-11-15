"use client";

import { CircleAlert, CircleCheck, LoaderCircle, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ANALYTICS_PROVIDERS, CREDENTIAL_TYPES, type AnalyticsProvider } from "@/lib/agentflow/credential-types";
import type { FlowConfig } from "@/lib/agentflow/flow-config";

type Credential = { id: string; name: string; provider: string };
type Status = { provider: AnalyticsProvider; ok: boolean; message: string; at: string };
type Analytics = FlowConfig["analytics"];

const ABOUT: Record<AnalyticsProvider, string> = {
  langfuse: "Each run becomes a Langfuse trace with a span per step, grouped by chat session.",
  langsmith: "Each run becomes a LangSmith run with a child run per step, in the project you choose.",
};

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Configuration > Analytics: send this flow's runs to Langfuse and LangSmith. */
export function AnalyticsSettings({ flowId, value, onChange }: { flowId: string; value: Analytics; onChange: (next: Analytics) => void }) {
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [status, setStatus] = useState<Status[]>([]);
  const [testing, setTesting] = useState<AnalyticsProvider | null>(null);
  const [results, setResults] = useState<Partial<Record<AnalyticsProvider, { ok: boolean; message: string }>>>({});

  const loadStatus = useCallback(async () => {
    const response = await fetch(`/api/flows/${encodeURIComponent(flowId)}/analytics`, { cache: "no-store" });
    if (response.ok) setStatus((await response.json()).status);
  }, [flowId]);

  useEffect(() => {
    void fetch("/api/credentials", { cache: "no-store" }).then(async (response) => { if (response.ok) setCredentials((await response.json()).credentials); }).catch(() => undefined);
    void loadStatus().catch(() => undefined);
  }, [loadStatus]);

  const set = <P extends AnalyticsProvider>(provider: P, change: Partial<Analytics[P]>) => onChange({ ...value, [provider]: { ...value[provider], ...change } });

  const test = async (provider: AnalyticsProvider) => {
    setTesting(provider);
    setResults((current) => ({ ...current, [provider]: undefined }));
    try {
      const response = await fetch(`/api/flows/${encodeURIComponent(flowId)}/analytics`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, analytics: value }) });
      const body = await response.json().catch(() => ({}));
      setResults((current) => ({ ...current, [provider]: response.ok ? { ok: true, message: `${CREDENTIAL_TYPES[provider].label} accepted a test trace. Look for "(test trace)" there.` } : { ok: false, message: body.message || body.error || "The test failed" } }));
    } finally {
      setTesting(null);
      void loadStatus().catch(() => undefined);
    }
  };

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">Traces are sent after each answer, in the background: a provider that is slow or down never slows or breaks a run. Questions and answers are sent to the provider, so check that suits your data.</p>
      {ANALYTICS_PROVIDERS.map((provider) => {
        const settings = value[provider];
        const label = CREDENTIAL_TYPES[provider].label;
        const options = credentials.filter((item) => item.provider === provider);
        const last = status.find((item) => item.provider === provider);
        const result = results[provider];
        return (
          <section aria-label={label} className="grid gap-2 rounded-lg border p-3" key={provider}>
            <div className="flex items-start justify-between gap-4">
              <div className="grid gap-0.5"><span className="text-sm font-medium">{label}</span><span className="text-xs text-muted-foreground">{ABOUT[provider]}</span></div>
              <Switch aria-label={`Send traces to ${label}`} checked={settings.enabled} onCheckedChange={(checked) => set(provider, { enabled: checked, ...(checked && !settings.credentialId && options[0] ? { credentialId: options[0].id } : {}) })} />
            </div>
            {settings.enabled && <>
              {options.length ? (
                <div className="grid gap-1">
                  <Label htmlFor={`${provider}-credential`}>Credential</Label>
                  <Select onValueChange={(next) => set(provider, { credentialId: String(next ?? "") })} value={options.some((item) => item.id === settings.credentialId) ? settings.credentialId : ""}>
                    <SelectTrigger className="w-full" id={`${provider}-credential`}><SelectValue placeholder={`Choose a ${label} credential`}>{(id: string) => options.find((item) => item.id === id)?.name ?? `Choose a ${label} credential`}</SelectValue></SelectTrigger>
                    <SelectContent>{options.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No {label} credential yet. Add one in <a className="text-primary underline" href="/workspace/resources">Credentials</a> with your {provider === "langfuse" ? "public and secret keys" : "API key"}, then come back.</p>
              )}
              {provider === "langfuse"
                ? <div className="grid gap-1"><Label htmlFor="langfuse-release">Release (optional)</Label><Input id="langfuse-release" maxLength={80} onChange={(event) => set("langfuse", { release: event.target.value })} placeholder="v1.2" value={value.langfuse.release} /></div>
                : <div className="grid gap-1"><Label htmlFor="langsmith-project">Project</Label><Input id="langsmith-project" maxLength={120} onChange={(event) => set("langsmith", { project: event.target.value })} placeholder="default" value={value.langsmith.project} /></div>}
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={!settings.credentialId || testing !== null} onClick={() => void test(provider)} size="sm" type="button" variant="outline">{testing === provider ? <LoaderCircle className="animate-spin" /> : <Send />}Send a test trace</Button>
                <span className="text-xs text-muted-foreground">Uses the settings above, saved or not.</span>
              </div>
            </>}
            {result && <p className={result.ok ? "flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-300" : "flex items-start gap-1.5 text-xs text-destructive"} role={result.ok ? "status" : "alert"}>{result.ok ? <CircleCheck className="mt-px size-3.5 shrink-0" /> : <CircleAlert className="mt-px size-3.5 shrink-0" />}{result.message}</p>}
            {!result && last && <p className="flex items-start gap-1.5 text-xs text-muted-foreground">{last.ok ? <CircleCheck className="mt-px size-3.5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-px size-3.5 shrink-0 text-destructive" />}<span className="[overflow-wrap:anywhere]">{timeFormat.format(new Date(last.at))}: {last.message}</span></p>}
          </section>
        );
      })}
      <p className="text-xs text-muted-foreground">Langfuse and LangSmith cloud hosts work as they are. For a self-hosted address, the server&apos;s OUTBOUND_ALLOWED_HOSTS must list its host name.</p>
    </div>
  );
}
