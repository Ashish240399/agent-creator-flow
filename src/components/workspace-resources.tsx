"use client";

import { ArrowLeft, Check, KeyRound, KeySquare, LoaderCircle, Pencil, Plus, Trash2, Variable } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiKeysPanel } from "@/components/api-keys-panel";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CREDENTIAL_PROVIDERS, CREDENTIAL_TYPES, type CredentialProvider } from "@/lib/agentflow/credential-types";

type Credential = { id: string; name: string; provider: CredentialProvider; publicFields?: Record<string, string>; secretConfigured: boolean; updatedAt: string };
type WorkspaceVariable = { id: string; name: string; type: "static" | "runtime"; valueConfigured: boolean; updatedAt: string };
type ApiResult = Record<string, unknown> & { error?: string; message?: string };

function responseMessage(result: ApiResult, fallback: string) {
  return result.message || result.error || fallback;
}

export function WorkspaceResources() {
  const router = useRouter();
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [variables, setVariables] = useState<WorkspaceVariable[]>([]);
  const [activeTab, setActiveTab] = useState("credentials");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [signedOut, setSignedOut] = useState(false);

  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [credentialName, setCredentialName] = useState("");
  const [credentialProvider, setCredentialProvider] = useState<CredentialProvider>("openai");
  const [credentialFields, setCredentialFields] = useState<Record<string, string>>({});
  const [variableId, setVariableId] = useState<string | null>(null);
  const [variableName, setVariableName] = useState("");
  const [variableType, setVariableType] = useState<"static" | "runtime">("static");
  const [variableValue, setVariableValue] = useState("");

  const loadResources = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [credentialResponse, variableResponse] = await Promise.all([
        fetch("/api/credentials", { cache: "no-store" }),
        fetch("/api/variables", { cache: "no-store" }),
      ]);
      const [credentialResult, variableResult] = await Promise.all([
        credentialResponse.json().catch(() => ({})) as Promise<ApiResult>,
        variableResponse.json().catch(() => ({})) as Promise<ApiResult>,
      ]);
      if (credentialResponse.status === 401 || variableResponse.status === 401) {
        setSignedOut(true);
        return;
      }
      if (!credentialResponse.ok) throw new Error(responseMessage(credentialResult, "Could not load credentials."));
      if (!variableResponse.ok) throw new Error(responseMessage(variableResult, "Could not load variables."));
      setCredentials(credentialResult.credentials as Credential[]);
      setVariables(variableResult.variables as WorkspaceVariable[]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load workspace resources.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadResources(); }, [loadResources]);
  // Open a tab from a link such as /workspace/resources?tab=apikeys.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "credentials" || tab === "variables" || tab === "apikeys") setActiveTab(tab);
  }, []);
  const showError = useCallback((message: string) => { setNotice(""); setError(message); }, []);
  const showNotice = useCallback((message: string) => { setError(""); setNotice(message); }, []);

  const resetCredentialForm = () => {
    setCredentialId(null);
    setCredentialName("");
    setCredentialProvider("openai");
    setCredentialFields({});
  };

  const resetVariableForm = () => {
    setVariableId(null);
    setVariableName("");
    setVariableType("static");
    setVariableValue("");
  };

  async function saveCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(credentialId ? `/api/credentials/${encodeURIComponent(credentialId)}` : "/api/credentials", {
        method: credentialId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: credentialName, provider: credentialProvider, fields: credentialFields }),
      });
      const result = await response.json().catch(() => ({})) as ApiResult;
      if (response.status === 401) { setSignedOut(true); return; }
      if (!response.ok) throw new Error(responseMessage(result, "Could not save this credential."));
      const saved = result.credential as Credential;
      setCredentials((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      resetCredentialForm();
      setNotice("Credential saved. Its secret is encrypted before storage and is never returned by the API.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this credential.");
    } finally {
      setBusy(false);
    }
  }

  async function removeCredential(item: Credential) {
    if (!window.confirm(`Delete ${item.name}? Flows using this credential must be updated first.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/credentials/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({})) as ApiResult;
      if (response.status === 401) { setSignedOut(true); return; }
      if (!response.ok) throw new Error(responseMessage(result, "Could not delete this credential."));
      setCredentials((current) => current.filter((credential) => credential.id !== item.id));
      if (credentialId === item.id) resetCredentialForm();
      setNotice("Credential deleted.");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this credential.");
    } finally {
      setBusy(false);
    }
  }

  async function saveVariable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(variableId ? `/api/variables/${encodeURIComponent(variableId)}` : "/api/variables", {
        method: variableId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: variableName,
          type: variableType,
          ...(variableType === "static" && (!variableId || variableValue !== "") ? { value: variableValue } : {}),
        }),
      });
      const result = await response.json().catch(() => ({})) as ApiResult;
      if (response.status === 401) { setSignedOut(true); return; }
      if (!response.ok) throw new Error(responseMessage(result, "Could not save this variable."));
      const saved = result.variable as WorkspaceVariable;
      setVariables((current) => [...current.filter((item) => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      resetVariableForm();
      setNotice(`Variable saved. Reference it in a flow as {{ $vars.${saved.name} }}.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this variable.");
    } finally {
      setBusy(false);
    }
  }

  async function removeVariable(item: WorkspaceVariable) {
    if (!window.confirm(`Delete variable ${item.name}? Any flow using it will no longer resolve that value.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/variables/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({})) as ApiResult;
      if (response.status === 401) { setSignedOut(true); return; }
      if (!response.ok) throw new Error(responseMessage(result, "Could not delete this variable."));
      setVariables((current) => current.filter((variable) => variable.id !== item.id));
      if (variableId === item.id) resetVariableForm();
      setNotice("Variable deleted.");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this variable.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="h-dvh overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col px-5 py-5 sm:px-8">
        <header className="flex items-center justify-between gap-4 border-b pb-5">
          <div className="flex items-center gap-3">
            <Button aria-label="Back to Agentflow" onClick={() => router.push("/")} size="icon" type="button" variant="ghost"><ArrowLeft aria-hidden="true" /></Button>
            <div>
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">WORKSPACE</p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight">Credentials, variables and API keys</h1>
            </div>
          </div>
          <ThemeToggle />
        </header>

        {error && <div className="mt-5 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</div>}
        {notice && <div className="mt-5 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200" role="status"><Check aria-hidden="true" className="size-4" />{notice}</div>}

        {signedOut ? (
          <section className="m-auto grid max-w-md justify-items-center gap-3 py-16 text-center">
            <KeyRound aria-hidden="true" className="size-8 text-primary" />
            <h2 className="text-lg font-semibold">Sign in to manage workspace resources</h2>
            <p className="text-sm text-muted-foreground">Return to Agentflow and sign in, then open Credentials and Variables again.</p>
            <Button onClick={() => router.push("/")} type="button"><ArrowLeft aria-hidden="true" />Back to Agentflow</Button>
          </section>
        ) : (
          <Tabs className="mt-6 flex-1" onValueChange={setActiveTab} value={activeTab}>
            <TabsList aria-label="Workspace resources" className="grid h-10 w-full max-w-lg grid-cols-3">
              <TabsTrigger className="gap-2" value="credentials"><KeyRound aria-hidden="true" />Credentials</TabsTrigger>
              <TabsTrigger className="gap-2" value="variables"><Variable aria-hidden="true" />Variables</TabsTrigger>
              <TabsTrigger className="gap-2" value="apikeys"><KeySquare aria-hidden="true" />API keys</TabsTrigger>
            </TabsList>

            <TabsContent className="mt-5" value="credentials">
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.82fr)]">
                <section className="rounded-xl border bg-card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div><h2 className="font-semibold">Saved credentials</h2><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Secrets are encrypted at rest and never returned by the API.</p></div>
                    <Badge variant="secondary">{credentials.length}</Badge>
                  </div>
                  {loading ? <Loading /> : credentials.length ? (
                    <ul className="mt-4 divide-y">
                      {credentials.map((item) => (
                        <li className="flex items-center gap-3 py-3" key={item.id}>
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><KeyRound aria-hidden="true" className="size-4" /></span>
                          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{item.name}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{CREDENTIAL_TYPES[item.provider]?.label ?? item.provider} · secret configured</p></div>
                          <Button aria-label={`Edit ${item.name}`} disabled={busy} onClick={() => { setCredentialId(item.id); setCredentialName(item.name); setCredentialProvider(item.provider); setCredentialFields({ ...(item.publicFields ?? {}) }); setNotice(""); }} size="icon-sm" type="button" variant="ghost"><Pencil aria-hidden="true" /></Button>
                          <Button aria-label={`Delete ${item.name}`} disabled={busy} onClick={() => void removeCredential(item)} size="icon-sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>
                        </li>
                      ))}
                    </ul>
                  ) : <Empty icon={<KeyRound aria-hidden="true" />} title="No credentials yet" detail="Add a model provider key or an HTTP credential, then select it on a node." />}
                </section>

                <form className="h-fit rounded-xl border bg-card p-5" onSubmit={saveCredential}>
                  <h2 className="font-semibold">{credentialId ? "Edit credential" : "Add credential"}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Use a descriptive name so builders can identify the key without seeing its value.</p>
                  <div className="mt-5 grid gap-4">
                    <div className="grid gap-2"><Label htmlFor="credential-name">Name</Label><Input autoComplete="off" id="credential-name" maxLength={100} onChange={(event) => setCredentialName(event.target.value)} placeholder="Production OpenAI" required value={credentialName} /></div>
                    <div className="grid gap-2"><Label htmlFor="credential-provider">Type</Label>
                      <Select onValueChange={(value) => { setCredentialProvider(value as CredentialProvider); setCredentialFields({}); }} value={credentialProvider}>
                        <SelectTrigger className="w-full" id="credential-provider"><SelectValue /></SelectTrigger>
                        <SelectContent>{CREDENTIAL_PROVIDERS.map((provider) => <SelectItem key={provider} value={provider}>{CREDENTIAL_TYPES[provider].label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    {CREDENTIAL_TYPES[credentialProvider].fields.map((field) => (
                      <div className="grid gap-2" key={field.name}>
                        <Label htmlFor={`credential-${field.name}`}>{field.label} {credentialId && field.secret && <span className="font-normal text-muted-foreground">(leave blank to keep current value)</span>}</Label>
                        <Input autoComplete={field.secret ? "new-password" : "off"} id={`credential-${field.name}`} maxLength={8192} onChange={(event) => setCredentialFields((current) => ({ ...current, [field.name]: event.target.value }))} placeholder={field.secret && credentialId ? "Enter a new value to replace it" : "placeholder" in field ? field.placeholder : undefined} required={!(field.secret && credentialId)} type={field.secret ? "password" : "text"} value={credentialFields[field.name] ?? ""} />
                      </div>
                    ))}
                    <div className="flex gap-2"><Button disabled={busy} type="submit">{busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Plus aria-hidden="true" />}{credentialId ? "Save changes" : "Save credential"}</Button>{credentialId && <Button onClick={resetCredentialForm} type="button" variant="outline">Cancel</Button>}</div>
                  </div>
                </form>
              </div>
            </TabsContent>

            <TabsContent className="mt-5" value="variables">
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.82fr)]">
                <section className="rounded-xl border bg-card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div><h2 className="font-semibold">Workspace variables</h2><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Static values are encrypted. Runtime values come from the server environment variable with the same name.</p></div>
                    <Badge variant="secondary">{variables.length}</Badge>
                  </div>
                  {loading ? <Loading /> : variables.length ? (
                    <ul className="mt-4 divide-y">
                      {variables.map((item) => (
                        <li className="flex items-center gap-3 py-3" key={item.id}>
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Variable aria-hidden="true" className="size-4" /></span>
                          <div className="min-w-0 flex-1"><p className="truncate font-mono text-sm font-medium">{item.name}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{item.type === "static" ? "Static · encrypted" : "Runtime · server environment"}</p></div>
                          <Button aria-label={`Edit ${item.name}`} disabled={busy} onClick={() => { setVariableId(item.id); setVariableName(item.name); setVariableType(item.type); setVariableValue(""); setNotice(""); }} size="icon-sm" type="button" variant="ghost"><Pencil aria-hidden="true" /></Button>
                          <Button aria-label={`Delete ${item.name}`} disabled={busy} onClick={() => void removeVariable(item)} size="icon-sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>
                        </li>
                      ))}
                    </ul>
                  ) : <Empty icon={<Variable aria-hidden="true" />} title="No variables yet" detail="Create a variable and reference it from prompts as {{ $vars.name }}." />}
                </section>

                <form className="h-fit rounded-xl border bg-card p-5" onSubmit={saveVariable}>
                  <h2 className="font-semibold">{variableId ? "Edit variable" : "Add variable"}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Use letters, numbers, and underscores. Names are workspace-wide.</p>
                  <div className="mt-5 grid gap-4">
                    <div className="grid gap-2"><Label htmlFor="variable-name">Name</Label><Input autoComplete="off" id="variable-name" maxLength={60} onChange={(event) => setVariableName(event.target.value.replace(/[^A-Za-z0-9_]/g, ""))} placeholder="support_email" required value={variableName} /></div>
                    <fieldset className="grid gap-2">
                      <legend className="text-sm font-medium">Value source</legend>
                      <div className="grid grid-cols-2 gap-2">
                        {(["static", "runtime"] as const).map((type) => <button aria-pressed={variableType === type} className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${variableType === type ? "border-primary bg-primary/5 text-primary" : "hover:bg-muted"}`} key={type} onClick={() => setVariableType(type)} type="button"><span className="block font-semibold">{type === "static" ? "Static" : "Runtime"}</span><span className="mt-1 block text-muted-foreground">{type === "static" ? "Stored encrypted" : "Read from server env"}</span></button>)}
                      </div>
                    </fieldset>
                    {variableType === "static" ? (
                      <div className="grid gap-2"><Label htmlFor="variable-value">Value {variableId && <span className="font-normal text-muted-foreground">(leave blank to keep current value)</span>}</Label><Textarea autoComplete="off" className="min-h-24 resize-y" id="variable-value" maxLength={8000} onChange={(event) => setVariableValue(event.target.value)} placeholder={variableId ? "Enter a new value to replace it" : "Variable value"} required={!variableId} value={variableValue} /></div>
                    ) : <p className="rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">At run time, <code className="font-mono text-foreground">{variableName || "VARIABLE_NAME"}</code> is read from the server environment. The value is never saved in the workspace database. The server admin must list the name in <code className="font-mono text-foreground">RUNTIME_VARIABLES_ALLOWED</code>; server secrets are always refused.</p>}
                    <div className="flex gap-2"><Button disabled={busy} type="submit">{busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Plus aria-hidden="true" />}{variableId ? "Save changes" : "Save variable"}</Button>{variableId && <Button onClick={resetVariableForm} type="button" variant="outline">Cancel</Button>}</div>
                  </div>
                </form>
              </div>
            </TabsContent>
            <TabsContent className="mt-5" value="apikeys">
              <ApiKeysPanel onError={showError} onNotice={showNotice} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </main>
  );
}

function Empty({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <div className="grid justify-items-center gap-2 py-12 text-center"><span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">{icon}</span><strong className="text-sm font-semibold">{title}</strong><p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{detail}</p></div>;
}

function Loading() {
  return <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" />Loading workspace resources</div>;
}
