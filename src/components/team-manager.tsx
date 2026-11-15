"use client";

import { ArrowLeft, Check, Copy, LoaderCircle, LogOut, Plus, Trash2, UserPlus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AccountSecurity } from "@/components/account-security";
import { AuditLog } from "@/components/audit-log";
import { SsoSettings } from "@/components/sso-settings";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { assignableRoles, can, canManageMember, ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from "@/lib/agentflow/permissions";

type Me = { user: { id: string; email: string }; workspace: { id: string; name: string; role: Role; ownerId: string }; workspaces: { id: string; name: string; role: Role }[] };
type Member = { userId: string; name: string; email: string; role: Role; joinedAt: string; you: boolean };
type Invite = { id: string; email: string; role: Role; createdAt: string; expiresAt: string; expired: boolean };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.message || body.error || "The request failed"), { status: response.status });
  return body;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const date = (value: string) => new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Members, invites and workspace settings for the active workspace (Phase 4). */
export function TeamManager() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("editor");
  const [inviteLink, setInviteLink] = useState<{ email: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [newWorkspace, setNewWorkspace] = useState("");
  const [confirmDelete, setConfirmDelete] = useState("");

  const role = me?.workspace.role;
  const manage = can(role, "members:manage");

  const load = useCallback(async () => {
    try {
      const current = await requestJson("/api/auth/me", { cache: "no-store" }) as Me;
      setMe(current);
      setWorkspaceName(current.workspace.name);
      const [memberResult, inviteResult] = await Promise.all([
        requestJson("/api/workspaces/current/members", { cache: "no-store" }),
        can(current.workspace.role, "members:manage") ? requestJson("/api/workspaces/current/invites", { cache: "no-store" }) : Promise.resolve({ invites: [] }),
      ]);
      setMembers(memberResult.members);
      setInvites(inviteResult.invites);
    } catch (cause) {
      if ((cause as { status?: number }).status === 401) setSignedOut(true);
      else setError(cause instanceof Error ? cause.message : "Could not load the team");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : "The request failed"); } finally { setBusy(false); }
  };

  const invite = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await requestJson("/api/workspaces/current/invites", json("POST", { email: inviteEmail, role: inviteRole }));
      setInviteLink({ email: result.invite.email, link: result.link });
      setCopied(false);
      setInviteEmail("");
      await load();
    });
  };

  const switchTo = (workspaceId: string) => void run(async () => {
    await requestJson("/api/workspaces/switch", json("POST", { workspaceId }));
    setInviteLink(null);
    await load();
    router.refresh();
  });

  if (signedOut) {
    return (
      <main className="grid h-dvh place-items-center bg-background p-6 text-center text-foreground">
        <div className="grid max-w-sm justify-items-center gap-3">
          <Users aria-hidden="true" className="size-8 text-primary" />
          <h1 className="text-lg font-semibold">Sign in to manage your team</h1>
          <Button onClick={() => router.push("/")} type="button"><ArrowLeft aria-hidden="true" />Back to Agentflow</Button>
        </div>
      </main>
    );
  }

  return (
    <main className="h-dvh overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-6 px-5 py-5 sm:px-8">
        <header className="flex items-center justify-between gap-4 border-b pb-5">
          <div className="flex min-w-0 items-center gap-3">
            <Button aria-label="Back to Agentflow" onClick={() => router.push("/")} size="icon" type="button" variant="ghost"><ArrowLeft aria-hidden="true" /></Button>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">WORKSPACE</p>
              <h1 className="mt-1 truncate text-xl font-semibold tracking-tight">Team · {me?.workspace.name ?? "…"}</h1>
            </div>
          </div>
          <ThemeToggle />
        </header>

        {error && <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</div>}
        {notice && <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200" role="status"><Check aria-hidden="true" className="size-4" />{notice}</div>}
        {!me && !error && <LoaderCircle aria-label="Loading" className="mx-auto size-5 animate-spin text-primary" />}

        {me && <>
          <section aria-labelledby="workspaces-title" className="grid gap-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold" id="workspaces-title">Your workspaces</h2>
              <span className="text-xs text-muted-foreground">You are <strong>{ROLE_LABELS[me.workspace.role]}</strong> here. {ROLE_DESCRIPTIONS[me.workspace.role]}</span>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {me.workspaces.map((item) => (
                <li className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm" key={item.id}>
                  <span className="min-w-0"><span className="block truncate font-medium">{item.name}</span><span className="text-xs text-muted-foreground">{ROLE_LABELS[item.role]}</span></span>
                  {item.id === me.workspace.id ? <Badge variant="secondary">Current</Badge> : <Button disabled={busy} onClick={() => switchTo(item.id)} size="sm" type="button" variant="outline">Switch</Button>}
                </li>
              ))}
            </ul>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await requestJson("/api/workspaces", json("POST", { name: newWorkspace })); setNewWorkspace(""); await load(); router.refresh(); setNotice("Workspace created. You're in it now."); }); }}>
              <div className="grid min-w-52 flex-1 gap-1"><Label htmlFor="new-workspace">New workspace</Label><Input id="new-workspace" maxLength={80} onChange={(event) => setNewWorkspace(event.target.value)} placeholder="Sales team" value={newWorkspace} /></div>
              <Button disabled={busy || !newWorkspace.trim()} type="submit"><Plus aria-hidden="true" />Create</Button>
            </form>
          </section>

          <section aria-labelledby="members-title" className="grid gap-3 rounded-xl border p-4">
            <h2 className="font-semibold" id="members-title">Members <span className="font-normal text-muted-foreground">({members.length})</span></h2>
            <div className="relative min-w-0 overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-2 font-medium">Person</th><th className="py-2 font-medium">Role</th><th className="py-2 font-medium">Joined</th><th className="py-2"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {members.map((member) => {
                    const editable = role && !member.you && canManageMember(role, member.role);
                    return (
                      <tr className="border-t" key={member.userId}>
                        <td className="py-2 pr-3"><span className="block font-medium">{member.name || member.email}{member.you && <span className="font-normal text-muted-foreground"> (you)</span>}</span>{member.name && <span className="text-xs text-muted-foreground">{member.email}</span>}</td>
                        <td className="py-2 pr-3">
                          {editable ? (
                            <Select onValueChange={(value) => void run(async () => { await requestJson(`/api/workspaces/current/members/${encodeURIComponent(member.userId)}`, json("PATCH", { role: value })); await load(); setNotice(`${member.email} is now ${ROLE_LABELS[value as Role]}.`); })} value={member.role}>
                              <SelectTrigger aria-label={`Role for ${member.email}`} className="h-8 w-32"><SelectValue>{(value: string) => ROLE_LABELS[value as Role] ?? value}</SelectValue></SelectTrigger>
                              <SelectContent>{assignableRoles(role).map((item) => <SelectItem key={item} value={item}>{ROLE_LABELS[item]}</SelectItem>)}</SelectContent>
                            </Select>
                          ) : <Badge variant={member.role === "owner" ? "default" : "secondary"}>{ROLE_LABELS[member.role]}</Badge>}
                        </td>
                        <td className="py-2 pr-3 text-muted-foreground">{date(member.joinedAt)}</td>
                        <td className="py-2 text-right">
                          {editable && <Button aria-label={`Remove ${member.email}`} disabled={busy} onClick={() => { if (window.confirm(`Remove ${member.email} from ${me.workspace.name}?`)) void run(async () => { await requestJson(`/api/workspaces/current/members/${encodeURIComponent(member.userId)}`, { method: "DELETE" }); await load(); }); }} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button>}
                          {member.you && member.role !== "owner" && <Button disabled={busy} onClick={() => { if (window.confirm(`Leave ${me.workspace.name}?`)) void run(async () => { await requestJson(`/api/workspaces/current/members/${encodeURIComponent(member.userId)}`, { method: "DELETE" }); await load(); router.refresh(); setNotice("You left the workspace."); }); }} size="sm" type="button" variant="outline"><LogOut aria-hidden="true" />Leave</Button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {manage && role && (
            <section aria-labelledby="invite-title" className="grid gap-3 rounded-xl border p-4">
              <h2 className="font-semibold" id="invite-title">Invite people</h2>
              <form className="flex flex-wrap items-end gap-2" onSubmit={invite}>
                <div className="grid min-w-56 flex-1 gap-1"><Label htmlFor="invite-email">Email</Label><Input autoComplete="off" id="invite-email" onChange={(event) => setInviteEmail(event.target.value)} placeholder="name@company.com" type="email" value={inviteEmail} /></div>
                <div className="grid gap-1">
                  <Label htmlFor="invite-role">Role</Label>
                  <Select onValueChange={(value) => setInviteRole(value as Role)} value={inviteRole}>
                    <SelectTrigger className="w-36" id="invite-role"><SelectValue>{(value: string) => ROLE_LABELS[value as Role] ?? value}</SelectValue></SelectTrigger>
                    <SelectContent>{assignableRoles(role).map((item) => <SelectItem key={item} value={item}>{ROLE_LABELS[item]}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <Button disabled={busy || !inviteEmail.trim()} type="submit"><UserPlus aria-hidden="true" />Create invite link</Button>
              </form>
              <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[inviteRole]} The link works once, for that email, for 7 days. No email is sent: copy the link and send it yourself.</p>
              {inviteLink && (
                <div className="grid gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm" role="status">
                  <span>Invite link for <strong>{inviteLink.email}</strong>. It is shown only now.</span>
                  <div className="flex gap-2">
                    <Input aria-label="Invite link" className="font-mono text-xs" readOnly value={inviteLink.link} onFocus={(event) => event.currentTarget.select()} />
                    <Button onClick={() => void navigator.clipboard.writeText(inviteLink.link).then(() => setCopied(true))} type="button" variant="outline">{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "Copied" : "Copy"}</Button>
                  </div>
                </div>
              )}
              {invites.length > 0 && (
                <ul aria-label="Open invites" className="grid gap-2">
                  {invites.map((item) => (
                    <li className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm" key={item.id}>
                      <span className="min-w-0 flex-1 truncate">{item.email}</span>
                      <Badge variant="secondary">{ROLE_LABELS[item.role]}</Badge>
                      <span className="text-xs text-muted-foreground">{item.expired ? "Expired" : `Expires ${date(item.expiresAt)}`}</span>
                      <Button aria-label={`Revoke invite for ${item.email}`} disabled={busy} onClick={() => void run(async () => { await requestJson(`/api/workspaces/current/invites/${encodeURIComponent(item.id)}`, { method: "DELETE" }); await load(); })} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {can(role, "workspace:manage") && (
            <section aria-labelledby="settings-title" className="grid gap-3 rounded-xl border p-4">
              <h2 className="font-semibold" id="settings-title">Workspace settings</h2>
              <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await requestJson("/api/workspaces/current", json("PATCH", { name: workspaceName })); await load(); setNotice("Workspace renamed."); }); }}>
                <div className="grid min-w-56 flex-1 gap-1"><Label htmlFor="workspace-name">Name</Label><Input id="workspace-name" maxLength={80} onChange={(event) => setWorkspaceName(event.target.value)} value={workspaceName} /></div>
                <Button disabled={busy || !workspaceName.trim() || workspaceName.trim() === me.workspace.name} type="submit" variant="outline">Rename</Button>
              </form>
            </section>
          )}

          {can(role, "members:manage") && <SsoSettings isOwner={role === "owner"} />}

          {can(role, "audit:read") && <AuditLog key={me.workspace.id} />}

          <AccountSecurity email={me.user.email} />

          {can(role, "workspace:delete") && (
            <section aria-labelledby="danger-title" className="grid gap-3 rounded-xl border border-destructive/30 p-4">
              <h2 className="font-semibold text-destructive" id="danger-title">Delete this workspace</h2>
              <p className="text-sm text-muted-foreground">Deletes every flow, conversation, run, document store, tool, credential, variable and API key in <strong>{me.workspace.name}</strong>, and removes its members. This can&apos;t be undone. You need another workspace to move to.</p>
              <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await requestJson("/api/workspaces/current", json("DELETE", { confirm: confirmDelete })); setConfirmDelete(""); await load(); router.refresh(); setNotice("Workspace deleted."); }); }}>
                <div className="grid min-w-56 flex-1 gap-1"><Label htmlFor="confirm-delete">Type <strong>{me.workspace.name}</strong> to confirm</Label><Input autoComplete="off" id="confirm-delete" onChange={(event) => setConfirmDelete(event.target.value)} value={confirmDelete} /></div>
                <Button disabled={busy || confirmDelete.trim() !== me.workspace.name} type="submit" variant="destructive"><Trash2 aria-hidden="true" />Delete workspace</Button>
              </form>
            </section>
          )}
        </>}
      </div>
    </main>
  );
}
