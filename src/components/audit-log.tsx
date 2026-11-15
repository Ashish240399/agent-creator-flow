"use client";

import { History } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type AuditEvent = { id: string; actorEmail: string; action: string; target: string; details?: Record<string, string | number | boolean>; at: string };

/** Plain-language descriptions of audit actions. */
const DESCRIBE: Record<string, (event: AuditEvent) => string> = {
  "workspace.create": (e) => `created the workspace ${e.target}`,
  "workspace.rename": (e) => `renamed the workspace from ${e.details?.from ?? "?"} to ${e.target}`,
  "workspace.delete": (e) => `deleted the workspace ${e.target}`,
  "member.invite": (e) => `invited ${e.target} as ${e.details?.role ?? "a member"}`,
  "member.join": (e) => `joined as ${e.details?.role ?? "a member"}`,
  "member.role": (e) => `changed ${e.target} from ${e.details?.from} to ${e.details?.to}`,
  "member.remove": (e) => `removed ${e.target}`,
  "member.leave": () => "left the workspace",
  "invite.revoke": (e) => `revoked the invite for ${e.target}`,
  "sso.update": (e) => `saved single sign-on settings (${e.target}${e.details?.requireSso ? ", SSO required" : ""}${e.details?.secretChanged ? ", new client secret" : ""})`,
  "sso.delete": () => "removed single sign-on",
  "sso.domain.add": (e) => `added the SSO domain ${e.target}`,
  "sso.domain.verify": (e) => `verified the SSO domain ${e.target}`,
  "sso.domain.remove": (e) => `removed the SSO domain ${e.target}`,
  "credential.create": (e) => `added the credential ${e.target}`,
  "credential.update": (e) => `changed the credential ${e.target}`,
  "credential.delete": (e) => `deleted the credential ${e.target}`,
  "apikey.create": (e) => `created the API key ${e.target}`,
  "apikey.update": (e) => `renamed an API key to ${e.target}`,
  "apikey.delete": (e) => `deleted the API key ${e.target}`,
  "account.password": () => "changed their password",
  "account.signout_all": () => "signed out on every other device",
};

/** The workspace's audit log for admins and the owner: who changed access or secrets, and when. */
export function AuditLog() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (before?: string) => {
    setLoading(true);
    try {
      const response = await fetch(`/api/workspaces/current/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "Could not load the activity");
      setEvents((current) => (before ? [...current, ...body.events] : body.events));
      setMore(body.more);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load the activity"); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <section aria-labelledby="audit-title" className="grid gap-3 rounded-xl border p-4">
      <h2 className="flex items-center gap-2 font-semibold" id="audit-title"><History aria-hidden="true" className="size-4 text-primary" />Activity</h2>
      <p className="text-sm text-muted-foreground">Changes to members, invites, single sign-on, credentials and API keys. Kept for a year.</p>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {!loading && !events.length && !error && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
      <ol className="grid gap-1.5">
        {events.map((event) => (
          <li className="flex flex-wrap gap-x-2 text-sm" key={event.id}>
            <time className="w-36 shrink-0 text-muted-foreground tabular-nums" dateTime={event.at}>{new Date(event.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
            <span className="min-w-0"><strong className="font-medium">{event.actorEmail}</strong> {(DESCRIBE[event.action] ?? ((e: AuditEvent) => `${e.action} ${e.target}`))(event)}</span>
          </li>
        ))}
      </ol>
      {more && <Button className="justify-self-start" disabled={loading} onClick={() => void load(events.at(-1)?.at)} size="sm" type="button" variant="outline">Older</Button>}
    </section>
  );
}
