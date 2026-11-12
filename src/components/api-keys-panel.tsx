"use client";

import { Check, Copy, KeyRound, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type ApiKey = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt?: string; flowCount: number; flows: { id: string; name: string }[] };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "The request failed");
  return body;
}

/** API keys protect deployed flows. The full key is shown once, right after it is created. */
export function ApiKeysPanel({ onNotice, onError }: { onNotice: (message: string) => void; onError: (message: string) => void }) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<{ name: string; secret: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/apikeys", { cache: "no-store" });
      // Signed out: the page already shows a sign-in prompt.
      if (response.status === 401) return;
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || "Could not load API keys.");
      setKeys(body.keys);
    }
    catch (error) { onError(error instanceof Error ? error.message : "Could not load API keys."); }
    finally { setLoading(false); }
  }, [onError]);

  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); } catch (error) { onError(error instanceof Error ? error.message : "Request failed"); }
    finally { setBusy(false); }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (editingId) {
        await requestJson(`/api/apikeys/${encodeURIComponent(editingId)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
        onNotice("API key renamed.");
      } else {
        const result = await requestJson("/api/apikeys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
        setNewSecret({ name: result.key.name, secret: result.secret });
        setCopied(false);
      }
      setName(""); setEditingId(null);
      await load();
    });
  };

  const remove = (key: ApiKey) => {
    if (!window.confirm(`Delete ${key.name}? Apps using it will stop working.`)) return;
    void run(async () => {
      await requestJson(`/api/apikeys/${encodeURIComponent(key.id)}`, { method: "DELETE" });
      onNotice("API key deleted.");
      await load();
    });
  };

  const copy = async () => {
    if (!newSecret) return;
    try { await navigator.clipboard.writeText(newSecret.secret); setCopied(true); } catch { onError("Copy failed. Select the key and copy it manually."); }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.82fr)]">
      <section className="rounded-xl border bg-card p-5">
        <div className="flex items-start justify-between gap-3">
          <div><h2 className="font-semibold">API keys</h2><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Assign a key to a flow in its Configuration to require <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>. Keys are stored hashed and cannot be shown again.</p></div>
          <Badge variant="secondary">{keys.length}</Badge>
        </div>
        {newSecret && (
          <div className="mt-4 grid gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs" role="status">
            <strong className="text-sm">Copy {newSecret.name} now</strong>
            <span className="text-muted-foreground">This is the only time the full key is shown. Store it somewhere safe, such as your app&apos;s secret settings.</span>
            <div className="flex gap-2"><Input aria-label="New API key" className="font-mono text-xs" onFocus={(event) => event.target.select()} readOnly value={newSecret.secret} /><Button onClick={() => void copy()} size="sm" type="button" variant="outline">{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "Copied" : "Copy"}</Button></div>
            <Button className="justify-self-start" onClick={() => setNewSecret(null)} size="sm" type="button" variant="ghost">I&apos;ve stored it</Button>
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" />Loading API keys</div>
        ) : keys.length ? (
          <ul className="mt-4 divide-y">
            {keys.map((key) => (
              <li className="flex items-center gap-3 py-3" key={key.id}>
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><KeyRound aria-hidden="true" className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{key.name}</p>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground"><code className="font-mono">{key.prefix}…</code> · {key.flowCount ? `used by ${key.flows.map((flow) => flow.name).join(", ")}` : "not assigned"} · {key.lastUsedAt ? `last used ${new Date(key.lastUsedAt).toLocaleString()}` : "never used"}</p>
                </div>
                <Button aria-label={`Rename ${key.name}`} disabled={busy} onClick={() => { setEditingId(key.id); setName(key.name); }} size="icon-sm" type="button" variant="ghost"><Pencil aria-hidden="true" /></Button>
                <Button aria-label={`Delete ${key.name}`} disabled={busy} onClick={() => remove(key)} size="icon-sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid justify-items-center gap-2 py-12 text-center"><span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground"><KeyRound aria-hidden="true" /></span><strong className="text-sm font-semibold">No API keys yet</strong><p className="max-w-xs text-xs leading-relaxed text-muted-foreground">Create a key, then assign it to a flow so only your apps can call it.</p></div>
        )}
      </section>
      <form className="h-fit rounded-xl border bg-card p-5" onSubmit={save}>
        <h2 className="font-semibold">{editingId ? "Rename API key" : "Create API key"}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Name keys after the app that uses them, so you know which to delete if one leaks.</p>
        <div className="mt-5 grid gap-4">
          <div className="grid gap-2"><Label htmlFor="api-key-name">Name</Label><Input autoComplete="off" id="api-key-name" maxLength={100} onChange={(event) => setName(event.target.value)} placeholder="Marketing website" required value={name} /></div>
          <div className="flex gap-2"><Button disabled={busy} type="submit">{busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Plus aria-hidden="true" />}{editingId ? "Save name" : "Create key"}</Button>{editingId && <Button onClick={() => { setEditingId(null); setName(""); }} type="button" variant="outline">Cancel</Button>}</div>
        </div>
      </form>
    </div>
  );
}
