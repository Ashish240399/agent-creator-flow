"use client";

import { useState, type FormEvent } from "react";

type AuthDialogProps = {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (email: string) => void;
};

export function AuthDialog({ open, onClose, onAuthenticated }: AuthDialogProps) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, ...(mode === "register" ? { name } : {}) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(typeof result.error === "string" ? result.error : "Could not sign in right now.");
        return;
      }
      setPassword("");
      onAuthenticated(result.user.email);
    } catch {
      setError("The server could not be reached. Check that the app is running.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="icon-button auth-dialog__close" onClick={onClose} aria-label="Close sign in dialog" type="button">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
        </button>
        <div className="auth-dialog__mark">A</div>
        <p className="eyebrow">YOUR WORKSPACE</p>
        <h2 id="auth-title">{mode === "register" ? "Create your workspace" : "Welcome back"}</h2>
        <p className="auth-dialog__intro">Save flows and keep your agent projects together.</p>

        <div className="auth-switch" role="tablist" aria-label="Account action">
          <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => { setMode("register"); setError(""); }}>Create account</button>
          <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => { setMode("login"); setError(""); }}>Sign in</button>
        </div>

        <form className="auth-form" onSubmit={submit}>
          {mode === "register" && (
            <label className="field-label">
              Name
              <input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" required maxLength={80} />
            </label>
          )}
          <label className="field-label">
            Email address
            <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" required maxLength={254} />
          </label>
          <label className="field-label">
            Password
            <input type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 10 characters" required minLength={10} maxLength={128} />
          </label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button button--primary auth-submit" type="submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}
            {!busy && <span aria-hidden="true">→</span>}
          </button>
        </form>
        <p className="auth-dialog__footnote">Your password is stored as a one-way hash.</p>
      </section>
    </div>
  );
}
