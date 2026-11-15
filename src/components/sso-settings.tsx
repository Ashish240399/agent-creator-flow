"use client";

import { Check, Copy, KeyRound, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ROLE_LABELS, type Role } from "@/lib/agentflow/permissions";

type Domain = { domain: string; verified: boolean; txtName: string; txtValue: string };
type Connection = { issuer: string; clientId: string; hasClientSecret: boolean; domains: Domain[]; defaultRole: Exclude<Role, "owner">; requireSso: boolean; enabled: boolean };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "The request failed");
  return body;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Input aria-label={label} className="min-w-0 font-mono text-xs" onFocus={(event) => event.currentTarget.select()} readOnly value={value} />
      <Button aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))} size="icon-sm" type="button" variant="outline">{copied ? <Check /> : <Copy />}</Button>
    </div>
  );
}

/** Single sign-on settings on the Team page: OpenID Connect provider, verified domains, default role, Require SSO. */
export function SsoSettings({ isOwner }: { isOwner: boolean }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [redirectUri, setRedirectUri] = useState("");
  const [form, setForm] = useState({ issuer: "", clientId: "", clientSecret: "", defaultRole: "editor" as Connection["defaultRole"], requireSso: false, enabled: true });
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const apply = (next: Connection | null) => {
    setConnection(next);
    if (next) setForm({ issuer: next.issuer, clientId: next.clientId, clientSecret: "", defaultRole: next.defaultRole, requireSso: next.requireSso, enabled: next.enabled });
  };

  const load = useCallback(async () => {
    const result = await requestJson("/api/workspaces/current/sso", { cache: "no-store" });
    setRedirectUri(result.redirectUri);
    apply(result.connection);
  }, []);
  useEffect(() => { void load().catch((cause) => setError(cause.message)); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : "The request failed"); } finally { setBusy(false); }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => { apply((await requestJson("/api/workspaces/current/sso", json("PUT", form))).connection); setNotice("Single sign-on saved."); });
  };

  return (
    <section aria-labelledby="sso-title" className="grid gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold" id="sso-title"><ShieldCheck aria-hidden="true" className="size-4 text-primary" />Single sign-on</h2>
        {connection && <Badge variant={connection.enabled && connection.domains.some((item) => item.verified) ? "default" : "secondary"}>{connection.enabled ? connection.domains.some((item) => item.verified) ? "On" : "Needs a verified domain" : "Off"}</Badge>}
      </div>
      <p className="text-sm text-muted-foreground">People with an email in a verified domain sign in through your identity provider (OpenID Connect: Google Workspace, Microsoft Entra ID, Okta, Auth0 and others). Their first sign-in adds them here with the default role. Part of the Business plan.</p>
      {error && <p className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="text-sm text-emerald-700 dark:text-emerald-300" role="status">{notice}</p>}

      <div className="grid gap-1"><Label>Redirect URI (add this in your identity provider)</Label><CopyField label="Redirect URI" value={redirectUri} /></div>

      <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
        <div className="grid gap-1 sm:col-span-2"><Label htmlFor="sso-issuer">Issuer URL</Label><Input disabled={!isOwner} id="sso-issuer" onChange={(event) => setForm({ ...form, issuer: event.target.value })} placeholder="https://accounts.google.com" value={form.issuer} /></div>
        <div className="grid gap-1"><Label htmlFor="sso-client-id">Client ID</Label><Input disabled={!isOwner} id="sso-client-id" onChange={(event) => setForm({ ...form, clientId: event.target.value })} value={form.clientId} /></div>
        <div className="grid gap-1"><Label htmlFor="sso-client-secret">Client secret</Label><Input autoComplete="off" disabled={!isOwner} id="sso-client-secret" onChange={(event) => setForm({ ...form, clientSecret: event.target.value })} placeholder={connection?.hasClientSecret ? "Saved (leave empty to keep)" : ""} type="password" value={form.clientSecret} /></div>
        <div className="grid gap-1">
          <Label htmlFor="sso-role">Role for new people</Label>
          <Select disabled={!isOwner} onValueChange={(value) => setForm({ ...form, defaultRole: value as Connection["defaultRole"] })} value={form.defaultRole}>
            <SelectTrigger className="w-full" id="sso-role"><SelectValue>{(value: string) => ROLE_LABELS[value as Role] ?? value}</SelectValue></SelectTrigger>
            <SelectContent>{(["admin", "editor", "viewer"] as const).map((item) => <SelectItem key={item} value={item}>{ROLE_LABELS[item]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid content-end gap-2">
          <label className="flex items-center justify-between gap-3 text-sm"><span>Turned on</span><Switch checked={form.enabled} disabled={!isOwner} onCheckedChange={(checked) => setForm({ ...form, enabled: checked })} /></label>
          <label className="flex items-center justify-between gap-3 text-sm" title="Turns off password sign-in and sign-up for verified domains. You, the owner, keep your password."><span>Require SSO for these domains</span><Switch checked={form.requireSso} disabled={!isOwner} onCheckedChange={(checked) => setForm({ ...form, requireSso: checked })} /></label>
        </div>
        {isOwner && <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button disabled={busy || !form.issuer.trim() || !form.clientId.trim()} type="submit"><KeyRound aria-hidden="true" />Save</Button>
          {connection && <Button disabled={busy} onClick={() => { if (window.confirm("Remove single sign-on? People who only sign in through it won't be able to sign in.")) void run(async () => { await requestJson("/api/workspaces/current/sso", { method: "DELETE" }); apply(null); setForm({ issuer: "", clientId: "", clientSecret: "", defaultRole: "editor", requireSso: false, enabled: true }); }); }} type="button" variant="ghost"><Trash2 aria-hidden="true" />Remove</Button>}
        </div>}
      </form>

      {connection && (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Domains</h3>
          {connection.domains.map((item) => (
            <div className="grid gap-2 rounded-lg border p-3 text-sm" key={item.domain}>
              <div className="flex flex-wrap items-center gap-2">
                <strong className="min-w-0 flex-1 truncate">{item.domain}</strong>
                <Badge variant={item.verified ? "default" : "secondary"}>{item.verified ? "Verified" : "Not verified"}</Badge>
                {isOwner && !item.verified && <Button disabled={busy} onClick={() => void run(async () => { apply((await requestJson("/api/workspaces/current/sso/domains", json("POST", { domain: item.domain, verify: true }))).connection); setNotice(`${item.domain} is verified.`); })} size="sm" type="button" variant="outline">Verify</Button>}
                {isOwner && <Button aria-label={`Remove ${item.domain}`} disabled={busy} onClick={() => void run(async () => { apply((await requestJson(`/api/workspaces/current/sso/domains?domain=${encodeURIComponent(item.domain)}`, { method: "DELETE" })).connection); })} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button>}
              </div>
              {!item.verified && <div className="grid gap-1 text-xs text-muted-foreground"><span>Add this TXT record at your DNS provider, then press Verify:</span><CopyField label={`TXT record name for ${item.domain}`} value={item.txtName} /><CopyField label={`TXT record value for ${item.domain}`} value={item.txtValue} /></div>}
            </div>
          ))}
          {isOwner && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { apply((await requestJson("/api/workspaces/current/sso/domains", json("POST", { domain }))).connection); setDomain(""); }); }}>
              <div className="grid min-w-48 flex-1 gap-1"><Label htmlFor="sso-domain">Add a domain</Label><Input id="sso-domain" onChange={(event) => setDomain(event.target.value)} placeholder="company.com" value={domain} /></div>
              <Button disabled={busy || !domain.trim()} type="submit" variant="outline">Add</Button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
