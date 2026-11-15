"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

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

  /** Single sign-on: the server finds the identity provider for this email's domain and we go there. */
  async function signInWithSso() {
    setError("");
    if (!email.trim()) { setError("Enter your work email first."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/sso/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.redirectUrl !== "string") { setError(result.message || "Single sign-on isn't available for this email."); return; }
      window.location.assign(result.redirectUrl);
    } catch {
      setError("The server could not be reached. Check that the app is running.");
    } finally {
      setBusy(false);
    }
  }

  function changeMode(value: string) {
    if (value === "login" || value === "register") {
      setMode(value);
      setError("");
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent className="w-full max-w-[400px] gap-0 rounded-2xl p-6 sm:p-7">
        <DialogHeader className="gap-0 text-left">
          <div className="mb-5 grid size-10 place-items-center rounded-xl bg-primary text-lg font-bold text-primary-foreground shadow-sm">
            A
          </div>
          <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">YOUR WORKSPACE</p>
          <DialogTitle className="mt-2 text-xl font-semibold tracking-tight">
            {mode === "register" ? "Create your workspace" : "Welcome back"}
          </DialogTitle>
          <DialogDescription className="mt-2 text-sm">
            Save flows and keep your agent projects together.
          </DialogDescription>
        </DialogHeader>

        <Tabs className="mt-6" onValueChange={changeMode} value={mode}>
          <TabsList aria-label="Account action" className="grid h-10 w-full grid-cols-2 rounded-lg bg-muted p-1">
            <TabsTrigger className="text-xs" value="register">Create account</TabsTrigger>
            <TabsTrigger className="text-xs" value="login">Sign in</TabsTrigger>
          </TabsList>
          <TabsContent className="mt-5" value={mode}>
            <form className="grid gap-4" onSubmit={submit}>
              {mode === "register" && (
                <div className="grid gap-2">
                  <Label htmlFor="auth-name">Name</Label>
                  <Input
                    autoComplete="name"
                    id="auth-name"
                    maxLength={80}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Your name"
                    required
                    value={name}
                  />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="auth-email">Email address</Label>
                <Input
                  autoComplete="email"
                  id="auth-email"
                  maxLength={254}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@company.com"
                  required
                  type="email"
                  value={email}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="auth-password">Password</Label>
                <Input
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  id="auth-password"
                  maxLength={128}
                  minLength={10}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === "login" ? "Not needed for SSO" : "At least 10 characters"}
                  required
                  type="password"
                  value={password}
                />
              </div>
              {error && (
                <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                  {error}
                </div>
              )}
              <Button className="mt-1 h-10 w-full" disabled={busy} type="submit">
                {busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}
                {!busy && <ArrowRight aria-hidden="true" />}
              </Button>
              {mode === "login" && (
                <Button className="h-10 w-full" disabled={busy} onClick={() => void signInWithSso()} type="button" variant="outline">
                  Sign in with SSO
                </Button>
              )}
            </form>
          </TabsContent>
        </Tabs>

        <p className="mt-5 text-center text-xs text-muted-foreground">
          Your password is stored as a one-way hash.
        </p>
      </DialogContent>
    </Dialog>
  );
}
