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
import {
  CONDITION_OPERATIONS,
  conditionRules,
  OPERATION_LABELS,
  UNARY_OPERATIONS,
  VARIABLE_SUGGESTIONS,
  type ConditionRule,
  type ConditionValueType,
  type KeyValue,
} from "@/lib/agentflow/nodes";

export type EdgeHandleRemap = (handle: string) => string | null;

type NodeSettingsProps = {
  node: CanvasNode;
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
}: {
  onInsert: (token: string) => void;
  upstream: { id: string; label: string }[];
  stateKeys: string[];
}) {
  const chips = [
    ...VARIABLE_SUGGESTIONS.map((item) => ({ token: item.token, title: item.description })),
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
}: {
  idPrefix: string;
  items: KeyValue[];
  onChange: (items: KeyValue[]) => void;
  keyOptions?: string[];
  valuePlaceholder: string;
  addLabel: string;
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
            <Input aria-label="Key" className="h-8 w-28 shrink-0 font-mono text-xs" maxLength={60} onChange={(event) => update(index, { key: event.target.value.replace(/[^\w]/g, "") })} placeholder="key" value={item.key} />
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

export function NodeSettings({ node, stateKeys, upstream, onConfigChange, onRemapSourceHandles }: NodeSettingsProps) {
  const { nodeType, config } = node.data;
  const text = (key: string, fallback = "") => (typeof config[key] === "string" ? (config[key] as string) : fallback);
  const chips = (key: string) => (
    <VariableChips onInsert={(token) => onConfigChange(key, appendToken(text(key), token))} stateKeys={stateKeys} upstream={upstream} />
  );

  if (nodeType === "start") {
    return (
      <>
        <div className="mx-4 mb-4 grid gap-1 rounded-lg border border-primary/15 bg-primary/[0.04] p-3 text-xs">
          <strong className="font-semibold">Chat input</strong>
          <span className="text-muted-foreground">The user&apos;s message is available as <code className="font-mono">{"{{ question }}"}</code>.</span>
        </div>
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
        <Field id="node-model" label="Model">
          <Select onValueChange={(value) => onConfigChange("model", String(value ?? ""))} value={text("model", "gpt-6-luna")}>
            <SelectTrigger className="w-full" id="node-model"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="gpt-6-luna">GPT-6 Luna</SelectItem>
              <SelectItem value="gpt-6.1-terra">GPT-6.1 Terra</SelectItem>
              <SelectItem value="gpt-6.1-sol">GPT-6.1 Sol</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field hint={chips("systemPrompt")} id="node-system-prompt" label="System instructions">
          <Textarea className="min-h-32 resize-y" id="node-system-prompt" maxLength={12_000} onChange={(event) => onConfigChange("systemPrompt", event.target.value)} placeholder="Tell the agent what it should do…" rows={6} value={text("systemPrompt")} />
        </Field>
        <Field hint={chips("inputMessage")} id="node-input" label="Input message">
          <Textarea className="min-h-16 resize-y font-mono text-xs" id="node-input" maxLength={4000} onChange={(event) => onConfigChange("inputMessage", event.target.value)} placeholder="{{ input }}" rows={2} value={text("inputMessage")} />
        </Field>
        <Field id="node-reasoning" label="Reasoning effort">
          <Select onValueChange={(value) => onConfigChange("reasoningEffort", String(value ?? ""))} value={text("reasoningEffort", "low")}>
            <SelectTrigger className="w-full" id="node-reasoning"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="low">Low · faster</SelectItem>
              <SelectItem value="medium">Medium · balanced</SelectItem>
              <SelectItem value="high">High · more thorough</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field id="node-max-tokens" label="Max output tokens">
          <Input id="node-max-tokens" max={4096} min={1} onChange={(event) => onConfigChange("maxTokens", Number(event.target.value))} type="number" value={Number(config.maxTokens ?? 1200)} />
        </Field>

        <SectionTitle>MEMORY</SectionTitle>
        <div className="flex items-center justify-between gap-3 px-4 pb-4">
          <div className="grid gap-1">
            <Label htmlFor="node-memory">Remember the conversation</Label>
            <span className="text-[11px] text-muted-foreground">Send earlier turns from this session.</span>
          </div>
          <Switch checked={memoryOn} id="node-memory" onCheckedChange={(checked) => onConfigChange("memory", checked)} />
        </div>
        {memoryOn && (
          <Field hint="How many recent user and assistant turns to include." id="node-memory-window" label="Window size">
            <Input id="node-memory-window" max={50} min={1} onChange={(event) => onConfigChange("memoryWindow", Number(event.target.value))} type="number" value={Number(config.memoryWindow ?? 20)} />
          </Field>
        )}
        <UpdateFlowState config={config} onConfigChange={onConfigChange} stateKeys={stateKeys} />
      </>
    );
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
