"use client";

import { LogOut, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Your own account: change the password, or sign out on every other device. */
export function AccountSecurity({ email }: { email: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const call = async (url: string, init: RequestInit, done: string) => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(url, init);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "The request failed");
      setMessage({ ok: true, text: done });
      return true;
    } catch (cause) {
      setMessage({ ok: false, text: cause instanceof Error ? cause.message : "The request failed" });
      return false;
    } finally { setBusy(false); }
  };

  const changePassword = (event: FormEvent) => {
    event.preventDefault();
    void call("/api/auth/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: current, newPassword: next }) }, "Password changed. Other devices are signed out.")
      .then((ok) => { if (ok) { setCurrent(""); setNext(""); } });
  };

  return (
    <section aria-labelledby="account-title" className="grid gap-3 rounded-xl border p-4">
      <h2 className="flex items-center gap-2 font-semibold" id="account-title"><ShieldCheck aria-hidden="true" className="size-4 text-primary" />Your account</h2>
      <p className="text-sm text-muted-foreground">Signed in as <strong>{email}</strong>.</p>
      <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={changePassword}>
        <div className="grid gap-1"><Label htmlFor="current-password">Current password</Label><Input autoComplete="current-password" id="current-password" onChange={(event) => setCurrent(event.target.value)} type="password" value={current} /></div>
        <div className="grid gap-1"><Label htmlFor="new-password">New password</Label><Input autoComplete="new-password" id="new-password" minLength={10} onChange={(event) => setNext(event.target.value)} placeholder="At least 10 characters" type="password" value={next} /></div>
        <Button disabled={busy || !current || next.length < 10} type="submit" variant="outline">Change password</Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-sm text-muted-foreground">Lost a laptop, or signed in somewhere you shouldn&apos;t have?</span>
        <Button disabled={busy} onClick={() => { if (window.confirm("Sign out on every other device and browser?")) void call("/api/auth/sessions", { method: "DELETE" }, "Signed out everywhere else."); }} type="button" variant="outline"><LogOut aria-hidden="true" />Sign out everywhere else</Button>
      </div>
      {message && <p className={message.ok ? "text-sm text-emerald-700 dark:text-emerald-300" : "text-sm text-destructive"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
    </section>
  );
}
