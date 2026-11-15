"use client";

import { Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { CanvasNode } from "@/components/flow-nodes";
import { CREDENTIAL_TYPES, HTTP_CREDENTIAL_PROVIDERS, MODEL_CATALOG, MODEL_PROVIDERS, modelProviderOf, type CredentialProvider } from "@/lib/agentflow/credential-types";
import { BUILT_IN_TOOLS, mcpActionName } from "@/lib/agentflow/tool-names";
import { FORM_FIELD_TYPES, MAX_FORM_FIELDS, type FormField } from "@/lib/agentflow/start-form";
import {
  CONDITION_OPERATIONS,
  conditionRules,
  ITERATION_VARIABLES,
  OPERATION_LABELS,
  UNARY_OPERATIONS,
  VARIABLE_SUGGESTIONS,
  type ConditionRule,
  type ConditionValueType,
  type KeyValue,
  type StructuredField,
} from "@/lib/agentflow/nodes";

export type EdgeHandleRemap = (handle: string) => string | null;

type NodeSettingsProps = {
  node: CanvasNode;
  credentials: { id: string; name: string; provider: string }[];
  documentStores: { id: string; name: string; chunkCount: number }[];
  tools: { id: string; name: string; kind: "customHttp" | "mcp" | "javascript"; selectedTools?: string[] }[];
  flows: { id: string; name: string }[];
  workspaceVariables: string[];
  /** Whether the server allows falling back to its own model keys. */
  serverModelKeys?: boolean;
  /** True for nodes inside an Iteration, which can read {{ $iteration }}. */
  insideIteration?: boolean;
  /** Flow state keys declared on the Start node. */
  stateKeys: string[];
  /** Upstream nodes the user can reference with {{ nodeId.output }}. */
  upstream: { id: string; label: string }[];
  onConfigChange: (key: string, value: unknown) => void;
  /** Renames or removes outgoing edges when condition handles change. */
  onRemapSourceHandles: (remap: EdgeHandleRemap) => void;
};

function Field({ id, label, hint, children }: { id?: string; label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2 px-4 pb-4">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <div className="text-[11px] leading-relaxed text-muted-foreground">{hint}</div>}
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <p className="mx-4 mt-2 mb-3 border-t pt-4 text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">{children}</p>;
}

/** Click a chip to append a variable to the field. */
function VariableChips({
  onInsert,
  upstream,
  stateKeys,
  workspaceVariables,
  insideIteration,
}: {
  onInsert: (token: string) => void;
  upstream: { id: string; label: string }[];
  stateKeys: string[];
  workspaceVariables: string[];
  insideIteration?: boolean;
}) {
  const chips = [
    ...VARIABLE_SUGGESTIONS.map((item) => ({ token: item.token, title: item.description })),
    ...(insideIteration ? ITERATION_VARIABLES.map((item) => ({ token: item.token, title: item.description })) : []),
    ...workspaceVariables.map((name) => ({ token: `{{ $vars.${name} }}`, title: `Workspace variable: ${name}` })),
    ...stateKeys.map((key) => ({ token: `{{ $flow.state.${key} }}`, title: `Flow state: ${key}` })),
    ...upstream.map((node) => ({ token: `{{ ${node.id}.output }}`, title: `Output of ${node.label}` })),
  ];
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <button
          className="rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-primary"
          key={chip.token}
          onClick={() => onInsert(chip.token)}
          title={chip.title}
          type="button"
        >
          {chip.token}
        </button>
      ))}
    </div>
  );
}

function appendToken(current: string, token: string) {
  return current && !/\s$/.test(current) ? `${current} ${token}` : `${current}${token}`;
}

function KeyValueEditor({
  idPrefix,
  items,
  onChange,
  keyOptions,
  valuePlaceholder,
  addLabel,
  keyPlaceholder = "key",
  looseKeys = false,
}: {
  idPrefix: string;
  items: KeyValue[];
  onChange: (items: KeyValue[]) => void;
  keyOptions?: string[];
  valuePlaceholder: string;
  addLabel: string;
  keyPlaceholder?: string;
  /** Allow hyphens and dots in keys, for query parameters and form fields. */
  looseKeys?: boolean;
}) {
  const update = (index: number, patch: Partial<KeyValue>) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const canAdd = !keyOptions || keyOptions.length > 0;
  return (
    <div className="grid gap-2">
      {items.map((item, index) => (
        <div className="flex items-center gap-1.5" key={`${idPrefix}-${index}`}>
          {keyOptions ? (
            <Select onValueChange={(value) => update(index, { key: String(value ?? "") })} value={item.key || null}>
              <SelectTrigger aria-label="State key" className="h-8 w-28 shrink-0 text-xs">
                <SelectValue placeholder="Key" />
              </SelectTrigger>
              <SelectContent>
                {keyOptions.map((key) => (
                  <SelectItem key={key} value={key}>{key}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input aria-label="Key" className="h-8 w-28 shrink-0 font-mono text-xs" maxLength={60} onChange={(event) => update(index, { key: event.target.value.replace(looseKeys ? /[^\w.\-[\]]/g : /[^\w]/g, "") })} placeholder={keyPlaceholder} value={item.key} />
          )}
          <Input aria-label="Value" className="h-8 min-w-0 flex-1 text-xs" maxLength={2000} onChange={(event) => update(index, { value: event.target.value })} placeholder={valuePlaceholder} value={item.value} />
          <Button aria-label="Remove" onClick={() => onChange(items.filter((_, i) => i !== index))} size="icon-sm" type="button" variant="ghost">
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ))}
      <Button
        className="h-8 justify-start border-dashed text-xs"
        disabled={!canAdd}
        onClick={() => onChange([...items, { key: keyOptions?.[0] ?? "", value: "" }])}
        type="button"
        variant="outline"
      >
        <Plus aria-hidden="true" />
        {addLabel}
      </Button>
    </div>
  );
}

function rawKeyValues(value: unknown): KeyValue[] {
  return Array.isArray(value)
    ? value.map((item) => ({ key: String((item as KeyValue)?.key ?? ""), value: String((item as KeyValue)?.value ?? "") }))
    : [];
}

function UpdateFlowState({ config, stateKeys, onConfigChange }: Pick<NodeSettingsProps, "stateKeys" | "onConfigChange"> & { config: Record<string, unknown> }) {
  return (
    <>
      <SectionTitle>UPDATE FLOW STATE</SectionTitle>
      <div className="grid gap-2 px-4 pb-4">
        <KeyValueEditor
          addLabel="Update a state key"
          idPrefix="update-state"
          items={rawKeyValues(config.updateFlowState)}
          keyOptions={stateKeys}
          onChange={(items) => onConfigChange("updateFlowState", items)}
          valuePlaceholder="{{ output }}"
        />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {stateKeys.length
            ? <>Use <code className="font-mono">{"{{ output }}"}</code> for this node&apos;s result.</>
            : "Declare state keys on the Start node first."}
        </p>
      </div>
    </>
  );
}

function ConditionEditor({ config, onConfigChange, onRemapSourceHandles }: Pick<NodeSettingsProps, "onConfigChange" | "onRemapSourceHandles"> & { config: Record<string, unknown> }) {
  const rules = conditionRules(config);
  const legacy = !Array.isArray(config.conditions);

  const save = (next: ConditionRule[]) => {
    if (legacy) {
      // Move edges from the old true/false handles onto the new list handles.
      onRemapSourceHandles((handle) => (handle === "true" ? "condition-0" : handle === "false" ? "else" : handle));
      onConfigChange("operator", undefined);
      onConfigChange("value", undefined);
    }
    onConfigChange("conditions", next);
  };

  const update = (index: number, patch: Partial<ConditionRule>) =>
    save(rules.map((rule, i) => {
      if (i !== index) return rule;
      const merged = { ...rule, ...patch };
      const allowed = CONDITION_OPERATIONS[merged.type] as readonly string[];
      return allowed.includes(merged.operation) ? merged : { ...merged, operation: "equal" };
    }));

  const remove = (index: number) => {
    onRemapSourceHandles((handle) => {
      const match = /^condition-(\d+)$/.exec(handle);
      if (!match) return handle;
      const position = Number(match[1]);
      if (position === index) return null;
      return position > index ? `condition-${position - 1}` : handle;
    });
    save(rules.filter((_, i) => i !== index));
  };

  return (
    <div className="grid gap-3 px-4 pb-4">
      {rules.map((rule, index) => (
        <div className="grid gap-2 rounded-lg border bg-muted/20 p-3" key={index}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Condition {index + 1}</span>
            <Button aria-label={`Remove condition ${index + 1}`} onClick={() => remove(index)} size="icon-xs" type="button" variant="ghost">
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
          <Select onValueChange={(value) => update(index, { type: value as ConditionValueType })} value={rule.type}>
            <SelectTrigger aria-label="Value type" className="h-8 w-full text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="string">Text</SelectItem>
              <SelectItem value="number">Number</SelectItem>
              <SelectItem value="boolean">Boolean</SelectItem>
            </SelectContent>
          </Select>
          <Input aria-label="Value 1" className="h-8 font-mono text-xs" onChange={(event) => update(index, { value1: event.target.value })} placeholder="{{ input }}" value={rule.value1} />
          <Select onValueChange={(value) => update(index, { operation: value as ConditionRule["operation"] })} value={rule.operation}>
            <SelectTrigger aria-label="Operation" className="h-8 w-full text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {CONDITION_OPERATIONS[rule.type].map((operation) => (
                <SelectItem key={operation} value={operation}>{OPERATION_LABELS[operation]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!UNARY_OPERATIONS.has(rule.operation) && (
            <Input aria-label="Value 2" className="h-8 text-xs" onChange={(event) => update(index, { value2: event.target.value })} placeholder={rule.type === "boolean" ? "true" : "Value to compare"} value={rule.value2} />
          )}
        </div>
      ))}
      <Button
        className="h-8 justify-start border-dashed text-xs"
        onClick={() => save([...rules, { type: "string", value1: "{{ input }}", operation: "contains", value2: "" }])}
        type="button"
        variant="outline"
      >
        <Plus aria-hidden="true" />
        Add condition
      </Button>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Conditions are checked in order. The first match takes its branch; if none match, the run follows <strong>else</strong>.
      </p>
    </div>
  );
}

const MEMORY_TYPE_LABELS: Record<string, string> = {
  allMessages: "All messages",
  windowSize: "Window of recent turns",
  conversationSummary: "Summary",
  conversationSummaryBuffer: "Summary buffer",
};

const FIELD_TYPE_LABELS: Record<FormField["type"], string> = { string: "Text", number: "Number", boolean: "Yes or no", options: "Choice" };

/** The Start node's form fields. Stored raw so half-typed names and options survive while editing. */
function FormFieldsEditor({ value, onChange }: { value: unknown; onChange: (fields: Record<string, unknown>[]) => void }) {
  const fields = Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null) : [];
  const update = (index: number, change: Record<string, unknown>) => onChange(fields.map((field, i) => (i === index ? { ...field, ...change } : field)));
  return (
    <div className="grid gap-2">
      {fields.map((field, index) => {
        const type = (FORM_FIELD_TYPES as readonly string[]).includes(String(field.type)) ? String(field.type) : "string";
        const prefix = `form-field-${index}`;
        return (
          <div className="grid gap-2 rounded-md border p-2" key={index}>
            <div className="grid grid-cols-2 gap-2">
              <Input aria-label={`Field ${index + 1} label`} className="h-8 text-xs" maxLength={120} onChange={(event) => {
                const label = event.target.value;
                // Suggest a name from the label until the person types one.
                const autoName = !field.name || field.name === slug(String(field.label ?? ""));
                update(index, autoName ? { label, name: slug(label) } : { label });
              }} placeholder="Label" value={String(field.label ?? "")} />
              <Input aria-label={`Field ${index + 1} name`} className="h-8 font-mono text-xs" maxLength={40} onChange={(event) => update(index, { name: event.target.value })} placeholder="name" value={String(field.name ?? "")} />
            </div>
            <div className="flex items-center gap-2">
              <Select onValueChange={(next) => update(index, { type: String(next ?? "string") })} value={type}>
                <SelectTrigger aria-label={`Field ${index + 1} type`} className="h-8 flex-1 text-xs" id={`${prefix}-type`}><SelectValue>{(current: string) => FIELD_TYPE_LABELS[current as FormField["type"]] ?? current}</SelectValue></SelectTrigger>
                <SelectContent>{FORM_FIELD_TYPES.map((item) => <SelectItem key={item} value={item}>{FIELD_TYPE_LABELS[item]}</SelectItem>)}</SelectContent>
              </Select>
              {type !== "boolean" && <label className="flex items-center gap-1.5 text-[11px]"><input checked={field.required === true} onChange={(event) => update(index, { required: event.target.checked })} type="checkbox" />Required</label>}
              <Button aria-label={`Remove field ${index + 1}`} onClick={() => onChange(fields.filter((_, i) => i !== index))} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button>
            </div>
            {type === "options" && <Input aria-label={`Field ${index + 1} options`} className="h-8 text-xs" onChange={(event) => update(index, { options: event.target.value.split(",") })} placeholder="Options, separated by commas" value={Array.isArray(field.options) ? field.options.join(",") : ""} />}
          </div>
        );
      })}
      <Button className="justify-self-start" disabled={fields.length >= MAX_FORM_FIELDS} onClick={() => onChange([...fields, { label: "", name: "", type: "string", required: false }])} size="sm" type="button" variant="outline"><Plus /> Add field</Button>
    </div>
  );
}

function slug(label: string): string {
  const words = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const name = words.map((word, index) => (index ? word[0].toUpperCase() + word.slice(1) : word)).join("");
  return /^[a-z]/.test(name) ? name.slice(0, 40) : "";
}

function ModelFields({ idPrefix, config, credentials, serverModelKeys, onConfigChange }: { idPrefix: string; config: Record<string, unknown>; credentials: NodeSettingsProps["credentials"]; serverModelKeys?: boolean; onConfigChange: NodeSettingsProps["onConfigChange"] }) {
  const provider = modelProviderOf(config);
  const catalog = MODEL_CATALOG[provider];
  const model = typeof config.model === "string" ? config.model : catalog[0]?.value ?? "";
  const known = catalog.some((item) => item.value === model);
  const providerLabel = MODEL_PROVIDERS.find((item) => item.id === provider)?.label ?? provider;
  const envKey = serverModelKeys ? MODEL_PROVIDERS.find((item) => item.id === provider)?.envKey : undefined;
  const ownKeys = credentials.filter((credential) => credential.provider === provider);
  return (
    <>
      <Field id={`${idPrefix}-provider`} label="Model provider">
        <Select onValueChange={(value) => { const next = String(value ?? "openai") as keyof typeof MODEL_CATALOG; onConfigChange("provider", next); onConfigChange("model", MODEL_CATALOG[next][0]?.value ?? ""); onConfigChange("credentialId", credentials.find((credential) => credential.provider === next)?.id); }} value={provider}>
          <SelectTrigger className="w-full" id={`${idPrefix}-provider`}><SelectValue /></SelectTrigger>
          <SelectContent>{MODEL_PROVIDERS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field hint="Pick a suggested model or type any model name the provider offers." id={`${idPrefix}-model`} label="Model">
        <Select onValueChange={(value) => onConfigChange("model", value === "__custom" ? "" : String(value ?? ""))} value={known ? model : "__custom"}>
          <SelectTrigger className="w-full" id={`${idPrefix}-model`}><SelectValue /></SelectTrigger>
          <SelectContent>
            {catalog.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            <SelectItem value="__custom">Other model name…</SelectItem>
          </SelectContent>
        </Select>
        {!known && <Input aria-label="Model name" className="font-mono text-xs" maxLength={120} onChange={(event) => onConfigChange("model", event.target.value.trim())} placeholder="model-name" value={model} />}
      </Field>
      <Field
        hint={ownKeys.length
          ? envKey ? `Server default uses ${envKey}. Your keys are encrypted at rest.` : "Your key is encrypted at rest and used only for your flows."
          : <>Add your own {providerLabel} API key in <a className="text-primary underline" href="/workspace/resources">Credentials</a>, then select it here.</>}
        id={`${idPrefix}-credential`}
        label="Your API key"
      >
        <Select onValueChange={(value) => onConfigChange("credentialId", value === "__server" ? undefined : String(value ?? ""))} value={typeof config.credentialId === "string" && config.credentialId ? config.credentialId : "__server"}>
          <SelectTrigger className="w-full" id={`${idPrefix}-credential`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__server">{envKey ? "Server default" : "Choose your key"}</SelectItem>
            {credentials.filter((credential) => credential.provider === provider).map((credential) => <SelectItem key={credential.id} value={credential.id}>{credential.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      {provider === "openai" ? (
        <Field id={`${idPrefix}-reasoning`} label="Reasoning effort">
          <Select onValueChange={(value) => onConfigChange("reasoningEffort", String(value ?? ""))} value={typeof config.reasoningEffort === "string" ? config.reasoningEffort : "low"}>
            <SelectTrigger className="w-full" id={`${idPrefix}-reasoning`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="low">Low · faster</SelectItem>
              <SelectItem value="medium">Medium · balanced</SelectItem>
              <SelectItem value="high">High · more thorough</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <Field hint="Leave blank for the provider default." id={`${idPrefix}-temperature`} label="Temperature">
          <Input id={`${idPrefix}-temperature`} max={2} min={0} onChange={(event) => onConfigChange("temperature", event.target.value === "" ? undefined : Number(event.target.value))} step={0.1} type="number" value={typeof config.temperature === "number" ? config.temperature : ""} />
        </Field>
      )}
    </>
  );
}

function StructuredOutputEditor({ config, onConfigChange }: Pick<NodeSettingsProps, "onConfigChange"> & { config: Record<string, unknown> }) {
  const fields: StructuredField[] = Array.isArray(config.structuredOutput) ? config.structuredOutput as StructuredField[] : [];
  const update = (index: number, patch: Partial<StructuredField>) => onConfigChange("structuredOutput", fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));
  return (
    <div className="grid gap-2 px-4 pb-4">
      {fields.map((field, index) => (
        <div className="grid gap-1.5 rounded-lg border bg-muted/20 p-2" key={index}>
          <div className="flex gap-1.5">
            <Input aria-label={`Field ${index + 1} key`} className="h-8 font-mono text-xs" maxLength={60} onChange={(event) => update(index, { key: event.target.value.replace(/[^\w]/g, "") })} placeholder="key" value={field.key} />
            <Select onValueChange={(value) => update(index, { type: value as StructuredField["type"] })} value={field.type}>
              <SelectTrigger aria-label={`Field ${index + 1} type`} className="h-8 w-28 shrink-0 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{["string", "number", "boolean", "enum", "array", "object"].map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent>
            </Select>
            <Button aria-label={`Remove field ${index + 1}`} onClick={() => onConfigChange("structuredOutput", fields.filter((_, i) => i !== index))} size="icon-sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /></Button>
          </div>
          {field.type === "enum" && <Input aria-label={`Field ${index + 1} values`} className="h-8 text-xs" onChange={(event) => update(index, { enumValues: event.target.value })} placeholder="Comma-separated values" value={field.enumValues ?? ""} />}
          <Input aria-label={`Field ${index + 1} description`} className="h-8 text-xs" maxLength={500} onChange={(event) => update(index, { description: event.target.value })} placeholder="Description for the model" value={field.description ?? ""} />
        </div>
      ))}
      <Button className="h-8 justify-start border-dashed text-xs" onClick={() => onConfigChange("structuredOutput", [...fields, { key: "", type: "string", description: "" }])} type="button" variant="outline"><Plus aria-hidden="true" />Add output field</Button>
      <p className="text-[11px] leading-relaxed text-muted-foreground">With fields set, the node returns a JSON object. Later nodes read one field with <code className="font-mono">{"{{ nodeId.output.key }}"}</code>.</p>
    </div>
  );
}

export function NodeSettings({ node, credentials, documentStores, tools, flows, workspaceVariables, insideIteration, serverModelKeys, stateKeys, upstream, onConfigChange, onRemapSourceHandles }: NodeSettingsProps) {
  const { nodeType, config } = node.data;
  const text = (key: string, fallback = "") => (typeof config[key] === "string" ? (config[key] as string) : fallback);
  const chips = (key: string) => (
    <VariableChips insideIteration={insideIteration} onInsert={(token) => onConfigChange(key, appendToken(text(key), token))} stateKeys={stateKeys} upstream={upstream} workspaceVariables={workspaceVariables} />
  );
  const number = (key: string, fallback: number) => (typeof config[key] === "number" ? (config[key] as number) : fallback);
  const selectedStores = Array.isArray(config.storeIds) ? config.storeIds.filter((id): id is string => typeof id === "string") : [];
  const selectedTools = Array.isArray(config.toolIds) ? config.toolIds.filter((id): id is string => typeof id === "string") : [];
  const approvalTools = Array.isArray(config.approvalToolIds) ? config.approvalToolIds.filter((id): id is string => typeof id === "string") : [];
  const toggleTool = (id: string, checked: boolean) => {
    onConfigChange("toolIds", checked ? [...selectedTools, id] : selectedTools.filter((item) => item !== id));
    if (!checked && approvalTools.includes(id)) onConfigChange("approvalToolIds", approvalTools.filter((item) => item !== id));
  };
  const approvalToggle = (id: string, label: string) => selectedTools.includes(id) && (
    <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[10px] text-muted-foreground" title="Pause the run and ask a person before this tool runs">
      <input aria-label={`${label} needs approval`} checked={approvalTools.includes(id)} onChange={(event) => onConfigChange("approvalToolIds", event.target.checked ? [...approvalTools, id] : approvalTools.filter((item) => item !== id))} type="checkbox" />
      Ask first
    </label>
  );
  const storePicker = (
    <div className="grid gap-2 px-4 pb-4">
      {documentStores.map((store) => (
        <label className="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-xs" key={store.id}>
          <input checked={selectedStores.includes(store.id)} onChange={(event) => onConfigChange("storeIds", event.target.checked ? [...selectedStores, store.id] : selectedStores.filter((id) => id !== store.id))} type="checkbox" />
          <span className="flex-1">{store.name}</span><span className="text-muted-foreground">{store.chunkCount} chunks</span>
        </label>
      ))}
      {!documentStores.length && <p className="text-xs text-muted-foreground">Create and upload a document in Document stores first.</p>}
    </div>
  );

  if (nodeType === "start") {
    return (
      <>
        <Field id="start-input-type" label="Starts with">
          <Select onValueChange={(value) => onConfigChange("inputType", String(value ?? "chat"))} value={config.inputType === "form" ? "form" : "chat"}>
            <SelectTrigger className="w-full" id="start-input-type"><SelectValue>{(value: string) => (value === "form" ? "A form" : "A chat message")}</SelectValue></SelectTrigger>
            <SelectContent><SelectItem value="chat">A chat message</SelectItem><SelectItem value="form">A form</SelectItem></SelectContent>
          </Select>
        </Field>
        {config.inputType === "form" ? <>
          <Field id="start-form-title" label="Form title"><Input id="start-form-title" maxLength={120} onChange={(event) => onConfigChange("formTitle", event.target.value)} placeholder="Request a quote" value={text("formTitle")} /></Field>
          <Field id="start-form-description" label="Description"><Textarea className="min-h-14 text-xs" id="start-form-description" maxLength={1000} onChange={(event) => onConfigChange("formDescription", event.target.value)} placeholder="Tell us a little about what you need." value={text("formDescription")} /></Field>
          <SectionTitle>FORM FIELDS</SectionTitle>
          <div className="grid gap-2 px-4 pb-4">
            <FormFieldsEditor onChange={(fields) => onConfigChange("formFields", fields)} value={config.formFields} />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Later steps read answers as <code className="font-mono">{"{{ $form.name }}"}</code>; <code className="font-mono">{"{{ question }}"}</code> has every answer as &ldquo;Label: value&rdquo; lines. The test chat and the widget show the form; the API takes <code className="font-mono">form</code>.
            </p>
          </div>
        </> : (
          <div className="mx-4 mb-4 grid gap-1 rounded-lg border border-primary/15 bg-primary/[0.04] p-3 text-xs">
            <strong className="font-semibold">Chat input</strong>
            <span className="text-muted-foreground">The user&apos;s message is available as <code className="font-mono">{"{{ question }}"}</code>.</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 px-4 pb-4">
          <div className="grid gap-1">
            <Label htmlFor="start-ephemeral">Ephemeral memory</Label>
            <span className="text-[11px] text-muted-foreground">Ignore earlier messages in this session.</span>
          </div>
          <Switch checked={config.ephemeralMemory === true} id="start-ephemeral" onCheckedChange={(checked) => onConfigChange("ephemeralMemory", checked)} />
        </div>
        <SectionTitle>FLOW STATE</SectionTitle>
        <div className="grid gap-2 px-4 pb-4">
          <KeyValueEditor
            addLabel="Declare a state key"
            idPrefix="flow-state"
            items={rawKeyValues(config.flowState)}
            onChange={(items) => onConfigChange("flowState", items)}
            valuePlaceholder="Default value"
          />
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            State lives for one run. Later nodes read it with <code className="font-mono">{"{{ $flow.state.key }}"}</code> and can only update keys declared here.
          </p>
        </div>
      </>
    );
  }

  if (nodeType === "agent" || nodeType === "llm") {
    const memoryOn = config.memory !== false;
    return (
      <>
        <ModelFields config={config} credentials={credentials} serverModelKeys={serverModelKeys} idPrefix="node" onConfigChange={onConfigChange} />
        <Field hint={chips("systemPrompt")} id="node-system-prompt" label="System instructions">
          <Textarea className="min-h-32 resize-y" id="node-system-prompt" maxLength={12_000} onChange={(event) => onConfigChange("systemPrompt", event.target.value)} placeholder="Tell the agent what it should do…" rows={6} value={text("systemPrompt")} />
        </Field>
        <Field hint={chips("inputMessage")} id="node-input" label="Input message">
          <Textarea className="min-h-16 resize-y font-mono text-xs" id="node-input" maxLength={4000} onChange={(event) => onConfigChange("inputMessage", event.target.value)} placeholder="{{ input }}" rows={2} value={text("inputMessage")} />
        </Field>
        <Field id="node-max-tokens" label="Max output tokens">
          <Input id="node-max-tokens" max={8192} min={1} onChange={(event) => onConfigChange("maxTokens", Number(event.target.value))} type="number" value={Number(config.maxTokens ?? 1200)} />
        </Field>

        {nodeType === "llm" && <><SectionTitle>JSON STRUCTURED OUTPUT</SectionTitle><StructuredOutputEditor config={config} onConfigChange={onConfigChange} /></>}

        {nodeType === "agent" && <>
          <SectionTitle>KNOWLEDGE</SectionTitle>{storePicker}
          {selectedStores.length > 0 && <>
            <Field hint="Context adds the best passages to every request. Search tool lets the agent decide when to look things up." id="agent-knowledge-mode" label="How the agent uses documents">
              <Select onValueChange={(value) => onConfigChange("knowledgeMode", String(value ?? "context"))} value={text("knowledgeMode", "context")}>
                <SelectTrigger className="w-full" id="agent-knowledge-mode"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="context">Add passages as context</SelectItem><SelectItem value="tool">Search tool the agent calls</SelectItem></SelectContent>
              </Select>
            </Field>
            {text("knowledgeMode") === "tool" && <Field id="agent-knowledge-description" label="Tool description"><Textarea className="min-h-16 text-xs" id="agent-knowledge-description" maxLength={1000} onChange={(event) => onConfigChange("knowledgeDescription", event.target.value)} placeholder="Search the product manuals for setup and troubleshooting steps." value={text("knowledgeDescription")} /></Field>}
            <Field id="agent-top-k" label="Passages per search"><Input id="agent-top-k" max={10} min={1} onChange={(event) => onConfigChange("topK", Number(event.target.value))} type="number" value={number("topK", 5)} /></Field>
            <div className="flex items-center justify-between gap-3 px-4 pb-4"><Label htmlFor="agent-return-sources">Return source documents</Label><Switch checked={config.returnSources !== false} id="agent-return-sources" onCheckedChange={(checked) => onConfigChange("returnSources", checked)} /></div>
          </>}
          <SectionTitle>TOOLS</SectionTitle>
          <div className="grid gap-2 px-4 pb-4">
            {BUILT_IN_TOOLS.map((builtIn) => (
              <label className="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-xs" key={builtIn.id}>
                <input checked={selectedTools.includes(builtIn.id)} onChange={(event) => toggleTool(builtIn.id, event.target.checked)} type="checkbox" />
                <span>{builtIn.label}</span><span className="ml-auto text-muted-foreground">{builtIn.detail}</span>
                {approvalToggle(builtIn.id, builtIn.label)}
              </label>
            ))}
            {tools.map((tool) => <label className="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-xs" key={tool.id}>
              <input checked={selectedTools.includes(tool.id)} onChange={(event) => toggleTool(tool.id, event.target.checked)} type="checkbox" />
              <span>{tool.name}</span><span className="ml-auto text-muted-foreground">{tool.kind === "mcp" ? "MCP" : tool.kind === "javascript" ? "JavaScript" : "Custom HTTP"}</span>
              {approvalToggle(tool.id, tool.name)}
            </label>)}
            {!tools.length && <p className="text-xs text-muted-foreground">Create custom or MCP tools in the Tools page.</p>}
            {selectedTools.length > 0 && <p className="text-[11px] leading-relaxed text-muted-foreground"><strong className="font-medium">Ask first</strong> pauses the run before that tool runs. The person approves or rejects in the chat, or your app sends <code className="font-mono">humanInput</code>.</p>}
          </div>
          <Field hint="Each round is one model call that may run tools." id="agent-max-iterations" label="Maximum tool rounds"><Input id="agent-max-iterations" max={12} min={1} onChange={(event) => onConfigChange("maxIterations", Number(event.target.value))} type="number" value={number("maxIterations", 6)} /></Field>
        </>}

        <SectionTitle>UPLOADS</SectionTitle>
        <div className="flex items-center justify-between gap-3 px-4 pb-4">
          <div className="grid gap-1">
            <Label htmlFor="node-image-uploads">Accept image uploads</Label>
            <span className="text-[11px] text-muted-foreground">People can attach images in chat, and this step sees them. Pick a model that reads images.</span>
          </div>
          <Switch checked={config.allowImageUploads === true} id="node-image-uploads" onCheckedChange={(checked) => onConfigChange("allowImageUploads", checked)} />
        </div>
        <SectionTitle>MEMORY</SectionTitle>
        <div className="flex items-center justify-between gap-3 px-4 pb-4">
          <div className="grid gap-1">
            <Label htmlFor="node-memory">Remember the conversation</Label>
            <span className="text-[11px] text-muted-foreground">Send earlier turns from this session.</span>
          </div>
          <Switch checked={memoryOn} id="node-memory" onCheckedChange={(checked) => onConfigChange("memory", checked)} />
        </div>
        {memoryOn && (
          <Field id="node-memory-type" label="Memory type">
            <Select onValueChange={(value) => onConfigChange("memoryType", String(value ?? "windowSize"))} value={text("memoryType", "windowSize")}>
              <SelectTrigger className="w-full" id="node-memory-type"><SelectValue>{(value: string) => MEMORY_TYPE_LABELS[value] ?? value}</SelectValue></SelectTrigger>
              <SelectContent>{Object.entries(MEMORY_TYPE_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        )}
        {memoryOn && text("memoryType", "windowSize") === "windowSize" && (
          <Field hint="How many recent user and assistant turns to include." id="node-memory-window" label="Window size">
            <Input id="node-memory-window" max={50} min={1} onChange={(event) => onConfigChange("memoryWindow", Number(event.target.value))} type="number" value={Number(config.memoryWindow ?? 20)} />
          </Field>
        )}
        {memoryOn && text("memoryType") === "conversationSummary" && (
          <p className="px-4 pb-4 text-[11px] leading-relaxed text-muted-foreground">Earlier turns are replaced by a summary this node&apos;s model writes: one extra model call per message once there is history.</p>
        )}
        {memoryOn && text("memoryType") === "conversationSummaryBuffer" && (
          <Field hint="Recent messages up to this many tokens are sent as they are; older ones are summarized by this node's model." id="node-memory-token-limit" label="Token limit">
            <Input id="node-memory-token-limit" max={100000} min={100} onChange={(event) => onConfigChange("maxTokenLimit", Number(event.target.value))} type="number" value={Number(config.maxTokenLimit ?? 2000)} />
          </Field>
        )}
        <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
      </>
    );
  }

  if (nodeType === "retriever") {
    return <>
      <SectionTitle>DOCUMENT STORES</SectionTitle>{storePicker}
      <Field hint={chips("query")} id="retriever-query" label="Retriever query">
        <Input id="retriever-query" onChange={(event) => onConfigChange("query", event.target.value)} placeholder="{{ input }}" value={text("query", "{{ input }}")} />
      </Field>
      <Field id="retriever-top-k" label="Number of chunks"><Input id="retriever-top-k" max={10} min={1} onChange={(event) => onConfigChange("topK", Number(event.target.value))} type="number" value={number("topK", 5)} /></Field>
      <Field hint="Text with metadata returns a JSON array of { pageContent, metadata }." id="retriever-format" label="Output format">
        <Select onValueChange={(value) => onConfigChange("outputFormat", String(value ?? "text"))} value={text("outputFormat", "text")}>
          <SelectTrigger className="w-full" id="retriever-format"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="text">Text</SelectItem><SelectItem value="textWithMetadata">Text with metadata</SelectItem></SelectContent>
        </Select>
      </Field>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "tool") {
    const chosen = tools.find((tool) => tool.id === text("toolId"));
    const actions = chosen?.kind === "mcp" ? chosen.selectedTools?.map((name) => ({ label: name, value: mcpActionName(chosen.name, name) })) ?? [] : chosen ? [{ label: chosen.name, value: chosen.name }] : BUILT_IN_TOOLS.filter((item) => item.id === text("toolId")).map((item) => ({ label: item.label, value: item.action }));
    const mapped = rawKeyValues(config.argumentList);
    return <>
      <Field id="tool-select" label="Tool">
        <Select onValueChange={(value) => { onConfigChange("toolId", String(value ?? "")); onConfigChange("actionName", ""); }} value={text("toolId") || null}>
          <SelectTrigger id="tool-select"><SelectValue placeholder="Select a tool" /></SelectTrigger>
          <SelectContent>{BUILT_IN_TOOLS.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}{tools.map((tool) => <SelectItem key={tool.id} value={tool.id}>{tool.name}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {chosen?.kind === "mcp" && <Field id="tool-action" label="MCP action"><Select onValueChange={(value) => onConfigChange("actionName", String(value ?? ""))} value={text("actionName") || null}><SelectTrigger id="tool-action"><SelectValue placeholder="Select an action" /></SelectTrigger><SelectContent>{actions.map((action) => <SelectItem key={action.value} value={action.value}>{action.label}</SelectItem>)}</SelectContent></Select></Field>}
      <SectionTitle>INPUT ARGUMENTS</SectionTitle>
      <div className="grid gap-2 px-4 pb-4">
        <KeyValueEditor addLabel="Map an argument" idPrefix="tool-args" items={mapped} keyPlaceholder="parameter" onChange={(items) => onConfigChange("argumentList", items)} valuePlaceholder="Text or {{ variable }}" />
        {chips("arguments")}
        <p className="text-[11px] leading-relaxed text-muted-foreground">Map each parameter to static text or a variable. Values are sent as text.</p>
      </div>
      {!mapped.length && <Field hint={<>Use a JSON object when an argument needs a number, boolean or nested value. Variable tokens such as <code>{"{{ input }}"}</code> are resolved before the call.</>} id="tool-arguments" label="Arguments as JSON">
        <Textarea className="min-h-24 font-mono text-xs" id="tool-arguments" onChange={(event) => onConfigChange("arguments", event.target.value)} value={text("arguments", "{}")} />
      </Field>}
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "http") {
    const method = text("method", "GET");
    const bodyType = text("bodyType", "json");
    const httpCredentials = credentials.filter((item) => (HTTP_CREDENTIAL_PROVIDERS as string[]).includes(item.provider));
    return <>
      <Field id="http-credential" label="Credential">
        <Select onValueChange={(value) => onConfigChange("credentialId", value === "__none" ? undefined : String(value ?? ""))} value={text("credentialId") || "__none"}>
          <SelectTrigger className="w-full" id="http-credential"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="__none">No credential</SelectItem>{httpCredentials.map((item) => <SelectItem key={item.id} value={item.id}>{item.name} · {CREDENTIAL_TYPES[item.provider as CredentialProvider]?.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field id="http-method" label="Method"><Select onValueChange={(value) => onConfigChange("method", String(value ?? "GET"))} value={method}><SelectTrigger id="http-method"><SelectValue /></SelectTrigger><SelectContent>{["GET", "POST", "PUT", "PATCH", "DELETE"].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></Field>
      <Field hint={<>The host must be in OUTBOUND_ALLOWED_HOSTS on the server. {chips("url")}</>} id="http-url" label="HTTPS URL"><Input id="http-url" onChange={(event) => onConfigChange("url", event.target.value)} placeholder="https://api.example.com/path" value={text("url")} /></Field>
      <SectionTitle>QUERY PARAMETERS</SectionTitle>
      <div className="px-4 pb-4"><KeyValueEditor addLabel="Add a parameter" idPrefix="http-query" items={rawKeyValues(config.queryParams)} looseKeys onChange={(items) => onConfigChange("queryParams", items)} valuePlaceholder="Value or {{ variable }}" /></div>
      <Field hint={chips("headers")} id="http-headers" label="Headers JSON"><Textarea className="font-mono text-xs" id="http-headers" onChange={(event) => onConfigChange("headers", event.target.value)} value={text("headers", "{}")} /></Field>
      {method !== "GET" && <>
        <Field id="http-body-type" label="Body type">
          <Select onValueChange={(value) => onConfigChange("bodyType", String(value ?? "json"))} value={bodyType}>
            <SelectTrigger className="w-full" id="http-body-type"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="json">JSON</SelectItem><SelectItem value="raw">Raw text</SelectItem><SelectItem value="formData">Form data</SelectItem><SelectItem value="formUrlEncoded">x-www-form-urlencoded</SelectItem></SelectContent>
          </Select>
        </Field>
        {bodyType === "formData" || bodyType === "formUrlEncoded"
          ? <div className="px-4 pb-4"><KeyValueEditor addLabel="Add a form field" idPrefix="http-form" items={rawKeyValues(config.formBody)} looseKeys onChange={(items) => onConfigChange("formBody", items)} valuePlaceholder="Value or {{ variable }}" /></div>
          : <Field hint={chips("body")} id="http-body" label="Body"><Textarea className="font-mono text-xs" id="http-body" onChange={(event) => onConfigChange("body", event.target.value)} value={text("body")} /></Field>}
      </>}
      <Field hint="JSON responses are compacted; base64 suits files and images." id="http-response-type" label="Response type">
        <Select onValueChange={(value) => onConfigChange("responseType", String(value ?? "json"))} value={text("responseType", "json")}>
          <SelectTrigger className="w-full" id="http-response-type"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="json">JSON</SelectItem><SelectItem value="text">Text</SelectItem><SelectItem value="base64">Base64 (binary)</SelectItem></SelectContent>
        </Select>
      </Field>
      <Field hint={<>Pass it on gives the next step <code className="font-mono">{'{"error": "HTTP 404", "status": 404, "body": …}'}</code>, so a Condition can branch on it. Network failures always stop the run.</>} id="http-error-mode" label="On an error response (4xx, 5xx)">
        <Select onValueChange={(value) => onConfigChange("errorResponses", String(value ?? "fail"))} value={text("errorResponses", "fail")}>
          <SelectTrigger className="w-full" id="http-error-mode"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="fail">Stop the run</SelectItem><SelectItem value="continue">Pass it on to the next step</SelectItem></SelectContent>
        </Select>
      </Field>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "iteration") {
    return <>
      <Field hint={<>Must resolve to a JSON array, at most 50 items. {chips("arrayInput")}</>} id="iteration-array" label="Array input">
        <Textarea className="min-h-16 font-mono text-xs" id="iteration-array" onChange={(event) => onConfigChange("arrayInput", event.target.value)} placeholder="{{ $flow.state.items }}" value={text("arrayInput", "{{ input }}")} />
      </Field>
      <div className="flex items-center justify-between gap-3 px-4 pb-4">
        <div className="grid gap-0.5">
          <Label htmlFor="iteration-parallel">Run items at the same time</Label>
          <span className="text-[11px] text-muted-foreground">Up to 5 at once. Results keep the item order. If steps inside update flow state, the item that finishes last wins.</span>
        </div>
        <Switch checked={config.parallel === true} id="iteration-parallel" onCheckedChange={(checked) => onConfigChange("parallel", checked)} />
      </div>
      <p className="px-4 pb-4 text-[11px] leading-relaxed text-muted-foreground">
        Select this Iteration and add nodes from the palette, or drag a node onto it. Children read the current item with <code className="font-mono">{"{{ $iteration }}"}</code> (or a field, <code className="font-mono">{"{{ $iteration.name }}"}</code>) and its position with <code className="font-mono">{"{{ $iteration.index }}"}</code>. The output is a JSON array of each item&apos;s last result.
      </p>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "humanInput") {
    return <>
      <div className="mx-4 mb-4 grid gap-1 rounded-lg border border-pink-500/20 bg-pink-500/[0.05] p-3 text-xs">
        <strong className="font-semibold">The run pauses here</strong>
        <span className="leading-relaxed text-muted-foreground">The chat shows your message with two buttons. The run continues on the Proceed or Reject branch, even after a restart. Apps resume it by sending <code className="font-mono">humanInput</code> with the same chatId.</span>
      </div>
      <Field hint={chips("description")} id="human-description" label="Message to the person">
        <Textarea className="min-h-24 resize-y" id="human-description" maxLength={4000} onChange={(event) => onConfigChange("description", event.target.value)} placeholder="Please review the draft before it is sent." value={text("description")} />
      </Field>
      <Field id="human-proceed" label="Proceed button"><Input id="human-proceed" maxLength={40} onChange={(event) => onConfigChange("proceedLabel", event.target.value)} placeholder="Proceed" value={text("proceedLabel")} /></Field>
      <Field id="human-reject" label="Reject button"><Input id="human-reject" maxLength={40} onChange={(event) => onConfigChange("rejectLabel", event.target.value)} placeholder="Reject" value={text("rejectLabel")} /></Field>
      <div className="flex items-center justify-between gap-3 px-4 pb-4">
        <div className="grid gap-1">
          <Label htmlFor="human-feedback">Allow feedback</Label>
          <span className="text-[11px] text-muted-foreground">The person&apos;s note becomes this step&apos;s output.</span>
        </div>
        <Switch checked={config.enableFeedback !== false} id="human-feedback" onCheckedChange={(checked) => onConfigChange("enableFeedback", checked)} />
      </div>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "customFunction") {
    return <>
      <SectionTitle>INPUT VARIABLES</SectionTitle>
      <div className="grid gap-2 px-4 pb-4">
        <KeyValueEditor addLabel="Add an input variable" idPrefix="code-inputs" items={rawKeyValues(config.inputVariables)} keyPlaceholder="name" onChange={(items) => onConfigChange("inputVariables", items)} valuePlaceholder="Text or {{ variable }}" />
        <p className="text-[11px] leading-relaxed text-muted-foreground">Each variable is available in the code as <code className="font-mono">$name</code>, resolved before the code runs.</p>
      </div>
      <Field hint={<>The body of an async function. Return text, or a value to send as JSON. Available: <code className="font-mono">$input</code>, <code className="font-mono">$flow.state</code>, <code className="font-mono">$flow.sessionId</code>, <code className="font-mono">$vars.NAME</code>{insideIteration ? <>, <code className="font-mono">$iteration.item</code></> : null}. The sandbox has no network, file or Node access and stops after 2 seconds.</>} id="code-body" label="JavaScript">
        <Textarea className="min-h-48 resize-y font-mono text-xs" id="code-body" maxLength={50_000} onChange={(event) => onConfigChange("code", event.target.value)} spellCheck={false} value={text("code")} />
      </Field>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "stickyNote") {
    return <Field hint="Notes are never executed." id="sticky-text" label="Note"><Textarea className="min-h-32" id="sticky-text" maxLength={4000} onChange={(event) => onConfigChange("text", event.target.value)} value={text("text")} /></Field>;
  }

  if (nodeType === "directReply") {
    return (
      <>
        <Field hint={chips("message")} id="node-reply" label="Reply message">
          <Textarea className="min-h-28 resize-y" id="node-reply" maxLength={4000} onChange={(event) => onConfigChange("message", event.target.value)} placeholder="Write the response to send…" rows={5} value={text("message")} />
        </Field>
        <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
      </>
    );
  }

  if (nodeType === "condition") {
    return <ConditionEditor config={config} onConfigChange={onConfigChange} onRemapSourceHandles={onRemapSourceHandles} />;
  }

  if (nodeType === "conditionAgent") {
    const scenarios = Array.isArray(config.scenarios) ? config.scenarios.map(String) : [];
    const updateScenario = (index: number, value: string) => onConfigChange("scenarios", scenarios.map((item, i) => i === index ? value : item));
    const removeScenario = (index: number) => {
      onRemapSourceHandles((handle) => {
        const match = /^condition-(\d+)$/.exec(handle);
        if (!match) return handle;
        const position = Number(match[1]);
        return position === index ? null : position > index ? `condition-${position - 1}` : handle;
      });
      onConfigChange("scenarios", scenarios.filter((_, i) => i !== index));
    };
    return <>
      <ModelFields config={config} credentials={credentials} serverModelKeys={serverModelKeys} idPrefix="condition-agent" onConfigChange={onConfigChange} />
      <Field hint={chips("instructions")} id="condition-agent-instructions" label="Instructions"><Textarea className="min-h-16" id="condition-agent-instructions" maxLength={4000} onChange={(event) => onConfigChange("instructions", event.target.value)} placeholder="You route customer messages for an online store." value={text("instructions")} /></Field>
      <Field hint={chips("inputMessage")} id="condition-agent-input" label="Input"><Textarea id="condition-agent-input" onChange={(event) => onConfigChange("inputMessage", event.target.value)} value={text("inputMessage", "{{ input }}")} /></Field>
      <SectionTitle>SCENARIOS</SectionTitle><div className="grid gap-2 px-4 pb-4">{scenarios.map((scenario, index) => <div className="flex gap-2" key={index}><Input aria-label={`Scenario ${index + 1}`} onChange={(event) => updateScenario(index, event.target.value)} placeholder={`Scenario ${index + 1}`} value={scenario} /><Button aria-label={`Remove scenario ${index + 1}`} onClick={() => removeScenario(index)} size="icon-sm" type="button" variant="ghost"><Trash2 /></Button></div>)}<Button onClick={() => onConfigChange("scenarios", [...scenarios, ""])} type="button" variant="outline"><Plus /> Add scenario</Button><p className="text-xs text-muted-foreground">The model chooses the first matching scenario or the else branch.</p></div>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  if (nodeType === "loop") {
    return <>
      <Field hint="Connect an earlier node to this Loop node before choosing it." id="loop-target" label="Loop back to"><Select onValueChange={(value) => onConfigChange("loopBackTo", String(value ?? ""))} value={text("loopBackTo") || null}><SelectTrigger id="loop-target"><SelectValue placeholder="Choose an earlier node" /></SelectTrigger><SelectContent>{upstream.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent></Select></Field>
      <Field id="loop-count" label="Maximum loop count"><Input id="loop-count" max={10} min={1} onChange={(event) => onConfigChange("maxLoopCount", Number(event.target.value))} type="number" value={Number(config.maxLoopCount ?? 5)} /></Field>
      <p className="px-4 pb-4 text-xs text-muted-foreground">After the final repetition, execution follows the Loop node&apos;s output edge.</p>
    </>;
  }

  if (nodeType === "executeFlow") {
    return <>
      <Field id="execute-flow-id" label="Flow"><Select onValueChange={(value) => onConfigChange("flowId", String(value ?? ""))} value={text("flowId") || null}><SelectTrigger id="execute-flow-id"><SelectValue placeholder="Choose a saved flow" /></SelectTrigger><SelectContent>{flows.map((flow) => <SelectItem key={flow.id} value={flow.id}>{flow.name}</SelectItem>)}</SelectContent></Select></Field>
      <Field hint={chips("inputMessage")} id="execute-flow-input" label="Input"><Textarea id="execute-flow-input" onChange={(event) => onConfigChange("inputMessage", event.target.value)} value={text("inputMessage", "{{ input }}")} /></Field>
      <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
    </>;
  }

  return (
    <div className="mx-4 mb-4 flex gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-900 dark:text-amber-200">
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-amber-500/15 font-bold">!</span>
      <div>
        <strong className="font-semibold">Code execution is paused</strong>
        <p className="mt-1 leading-relaxed text-amber-800/80 dark:text-amber-200/80">Custom code will stay disabled until an isolated sandbox is configured.</p>
      </div>
    </div>
  );
}
