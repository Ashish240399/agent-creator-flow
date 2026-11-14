"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;

type SaveTemplateDialogProps = {
  flow: { id: string; name: string; description?: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (template: { id: string; name: string }) => void;
};

/** Saves a copy of a flow as one of the workspace's templates. Credentials and deployment settings stay behind. */
export function SaveTemplateDialog({ flow, open, onOpenChange, onSaved }: SaveTemplateDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [usecases, setUsecases] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !flow) return;
    setName(flow.name.slice(0, MAX_NAME));
    setDescription((flow.description ?? "").slice(0, MAX_DESCRIPTION));
    setUsecases("");
    setError("");
  }, [open, flow]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!flow || !name.trim() || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flowId: flow.id, name: name.trim(), description: description.trim(), usecases }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || "Could not save the template");
      onSaved?.(body.template);
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the template");
    } finally {
      setSaving(false);
    }
  };

  return <Dialog onOpenChange={(next) => { if (!saving) onOpenChange(next); }} open={open}>
    <DialogContent className="sm:max-w-md">
      <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
        <DialogHeader>
          <DialogTitle>Save as template</DialogTitle>
          <DialogDescription>A copy of the graph goes into the Yours tab of Templates. Model keys and deployment settings are left out; whoever uses it picks their own.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="template-name">Name</Label>
          <Input autoFocus id="template-name" maxLength={MAX_NAME} onChange={(event) => setName(event.target.value)} required value={name} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="template-description">Description</Label>
          <Textarea id="template-description" maxLength={MAX_DESCRIPTION} onChange={(event) => setDescription(event.target.value)} placeholder="What it does and when to use it" rows={3} value={description} />
          <p className="text-right text-xs text-muted-foreground">{description.length}/{MAX_DESCRIPTION}</p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="template-usecases">Use cases</Label>
          <Input aria-describedby="template-usecases-hint" id="template-usecases" maxLength={200} onChange={(event) => setUsecases(event.target.value)} placeholder="support, triage" value={usecases} />
          <p className="text-xs text-muted-foreground" id="template-usecases-hint">Separate with commas. Up to 6, used as filters.</p>
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button disabled={saving} onClick={() => onOpenChange(false)} type="button" variant="outline">Cancel</Button>
          <Button disabled={!name.trim() || saving} type="submit">{saving ? "Saving…" : "Save template"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
