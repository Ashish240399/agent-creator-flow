"use client";

import { LoaderCircle, LogIn, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AuthDialog } from "@/components/auth-dialog";
import { Button } from "@/components/ui/button";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from "@/lib/agentflow/permissions";

type InviteInfo = { workspaceName: string; email: string; role: Role; expired: boolean; accepted: boolean };

/** The page an invite link opens: shows the workspace and role, then joins with the right account. */
export function InviteAccept({ token }: { token: string }) {
  const router = useRouter();
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [signedInAs, setSignedInAs] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  const load = useCallback(async () => {
    const [inviteResponse, meResponse] = await Promise.all([
      fetch(`/api/invites/${encodeURIComponent(token)}`, { cache: "no-store" }),
      fetch("/api/auth/me", { cache: "no-store" }),
    ]);
    const body = await inviteResponse.json().catch(() => ({}));
    if (!inviteResponse.ok) setError(body.message || "This invite link is not valid.");
    else setInvite(body);
    const me = await meResponse.json().catch(() => ({}));
    setSignedInAs(meResponse.ok ? me.user?.email ?? null : null);
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const accept = async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/invites/${encodeURIComponent(token)}`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "Could not join the workspace");
      router.push("/workspace/team");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not join the workspace");
      setBusy(false);
    }
  };

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setSignedInAs(null);
    setAuthOpen(true);
  };

  const wrongAccount = Boolean(invite && signedInAs && signedInAs.toLowerCase() !== invite.email);

  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
      <section className="grid w-full max-w-md gap-4 rounded-2xl border bg-card p-6 shadow-sm">
        <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary"><Users aria-hidden="true" className="size-5" /></div>
        {!invite && !error && <LoaderCircle aria-label="Loading" className="size-5 animate-spin text-primary" />}
        {invite && <>
          <div className="grid gap-1">
            <h1 className="text-lg font-semibold">Join {invite.workspaceName}</h1>
            <p className="text-sm text-muted-foreground">You&apos;re invited as <strong>{ROLE_LABELS[invite.role]}</strong>. {ROLE_DESCRIPTIONS[invite.role]}</p>
            <p className="text-sm text-muted-foreground">This invite is for <strong>{invite.email}</strong>.</p>
          </div>
          {invite.accepted ? <p className="text-sm">This invite was already used.</p>
            : invite.expired ? <p className="text-sm">This invite has expired. Ask for a new one.</p>
            : signedInAs === undefined ? null
            : !signedInAs ? <Button onClick={() => setAuthOpen(true)} type="button"><LogIn aria-hidden="true" />Sign in or create an account as {invite.email}</Button>
            : wrongAccount ? <div className="grid gap-2 text-sm"><p>You&apos;re signed in as <strong>{signedInAs}</strong>. Sign in as {invite.email} to accept.</p><Button onClick={() => void signOut()} type="button" variant="outline">Switch account</Button></div>
            : <Button disabled={busy} onClick={() => void accept()} type="button">{busy ? "Joining…" : `Join ${invite.workspaceName}`}</Button>}
        </>}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </section>
      <AuthDialog onAuthenticated={(email) => { setAuthOpen(false); setSignedInAs(email); }} onClose={() => setAuthOpen(false)} open={authOpen} />
    </main>
  );
}
