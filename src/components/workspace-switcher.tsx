"use client";

import { Check, ChevronDown, CreditCard, Plus, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ROLE_LABELS, type Role } from "@/lib/agentflow/permissions";

type Workspace = { id: string; name: string; role: Role };

/**
 * The workspace menu in the builder's header: shows the active workspace and role, switches to another one
 * (reloading the page so every list comes from it), and links to Team. Signed out it shows "Preview workspace".
 */
export function WorkspaceSwitcher({ signedIn }: { signedIn: boolean }) {
  const [current, setCurrent] = useState<Workspace | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!signedIn) { setCurrent(null); return; }
    void fetch("/api/auth/me", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((me) => {
        if (!me?.workspace) return;
        setCurrent({ id: me.workspace.id, name: me.workspace.name, role: me.workspace.role });
        setWorkspaces(me.workspaces ?? []);
      })
      .catch(() => undefined);
  }, [signedIn]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", close); };
  }, [open]);

  const switchTo = async (workspaceId: string) => {
    setError("");
    const response = await fetch("/api/workspaces/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceId }) });
    if (!response.ok) { setError((await response.json().catch(() => ({}))).message ?? "Could not switch"); return; }
    // Start fresh in the other workspace: its flows, credentials and tools.
    window.location.assign("/");
  };

  const label = current?.name ?? (signedIn ? "Workspace" : "Preview workspace");
  return (
    <div className="relative" ref={menuRef}>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-accent/60 disabled:cursor-default disabled:hover:bg-transparent"
        disabled={!signedIn}
        onClick={() => setOpen((value) => !value)}
        title={current ? `${current.name} · ${ROLE_LABELS[current.role]}` : undefined}
        type="button"
      >
        <span className="grid size-6 place-items-center rounded-lg bg-primary/10 text-[10px] font-bold text-primary">{label.slice(0, 1).toUpperCase()}</span>
        <span className="max-w-40 truncate">{label}</span>
        {current && <ChevronDown aria-hidden="true" className="size-3.5" />}
      </button>
      {open && current && (
        <div className="absolute top-full left-0 z-50 mt-1 grid w-64 gap-1 rounded-xl border bg-popover p-1.5 text-sm text-popover-foreground shadow-lg" role="menu">
          <p className="px-2 pt-1 pb-0.5 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground">WORKSPACES</p>
          {workspaces.map((item) => (
            <button className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent" key={item.id} onClick={() => (item.id === current.id ? setOpen(false) : void switchTo(item.id))} role="menuitemradio" aria-checked={item.id === current.id} type="button">
              <span className="min-w-0 flex-1"><span className="block truncate">{item.name}</span><span className="text-[11px] text-muted-foreground">{ROLE_LABELS[item.role]}</span></span>
              {item.id === current.id && <Check aria-hidden="true" className="size-4 text-primary" />}
            </button>
          ))}
          <div className="my-1 h-px bg-border" />
          <a className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent" href="/workspace/team" role="menuitem"><Users aria-hidden="true" className="size-4" />Team and workspaces</a>
          <a className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent" href="/workspace/billing" role="menuitem"><CreditCard aria-hidden="true" className="size-4" />Plan and usage</a>
          <a className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent" href="/workspace/team#workspaces-title" role="menuitem"><Plus aria-hidden="true" className="size-4" />New workspace</a>
          {error && <p className="px-2 pb-1 text-xs text-destructive" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
