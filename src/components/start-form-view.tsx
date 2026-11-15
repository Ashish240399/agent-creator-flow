"use client";

import { Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { checkFormValues, FormError, type FormValues, type StartForm } from "@/lib/agentflow/start-form";

/** The Start node's form in the test chat. Checks answers the same way the server does before sending. */
export function StartFormView({ form, disabled, onSubmit }: { form: StartForm; disabled?: boolean; onSubmit: (values: FormValues) => void }) {
  const [raw, setRaw] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState("");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const values = checkFormValues(form, raw);
      setError("");
      onSubmit(values);
      setRaw({});
    } catch (cause) {
      setError(cause instanceof FormError ? cause.message : "Check the form");
    }
  };

  return (
    <form aria-label={form.title || "Start form"} className="mx-3 mb-2 grid gap-3 rounded-xl border bg-card p-3 shadow-sm" onSubmit={submit}>
      {(form.title || form.description) && (
        <div className="grid gap-0.5">
          {form.title && <h3 className="text-sm font-semibold">{form.title}</h3>}
          {form.description && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{form.description}</p>}
        </div>
      )}
      {form.fields.map((field) => {
        const id = `start-form-${field.name}`;
        const label = `${field.label || field.name}${field.required && field.type !== "boolean" ? " *" : ""}`;
        if (field.type === "boolean") {
          return (
            <div className="flex items-center justify-between gap-3" key={field.name}>
              <Label htmlFor={id}>{field.label || field.name}</Label>
              <Switch checked={raw[field.name] === true} id={id} onCheckedChange={(checked) => setRaw((current) => ({ ...current, [field.name]: checked }))} />
            </div>
          );
        }
        if (field.type === "options") {
          return (
            <div className="grid gap-1" key={field.name}>
              <Label htmlFor={id}>{label}</Label>
              <Select onValueChange={(value) => setRaw((current) => ({ ...current, [field.name]: String(value ?? "") }))} value={typeof raw[field.name] === "string" ? String(raw[field.name]) : ""}>
                <SelectTrigger className="w-full" id={id}><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>{field.options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          );
        }
        return (
          <div className="grid gap-1" key={field.name}>
            <Label htmlFor={id}>{label}</Label>
            <Input
              id={id}
              inputMode={field.type === "number" ? "decimal" : undefined}
              maxLength={10_000}
              onChange={(event) => setRaw((current) => ({ ...current, [field.name]: event.target.value }))}
              required={field.required}
              type={field.type === "number" ? "number" : "text"}
              value={typeof raw[field.name] === "string" ? String(raw[field.name]) : ""}
            />
          </div>
        );
      })}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <Button className="justify-self-end" disabled={disabled} size="sm" type="submit"><Send aria-hidden="true" /> Submit</Button>
    </form>
  );
}
