// Start node with form input (PRD 9.1): instead of a chat message, the run starts from a form.
// Later steps read the answers as {{ $form.name }}. Shared by the engine, the API, the validator and the chat UIs.

import { z } from "zod";
import { canonicalNodeKind, nodeConfig } from "@/lib/agentflow/nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";

export const FORM_FIELD_TYPES = ["string", "number", "boolean", "options"] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];
export const MAX_FORM_FIELDS = 20;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export type FormField = { name: string; label: string; type: FormFieldType; required: boolean; options: string[] };
export type StartForm = { title: string; description: string; fields: FormField[] };
export type FormValues = Record<string, string | number | boolean>;

/** What a caller sends as `form`: the field names and their answers. */
export const formValuesSchema = z.record(z.string().max(40), z.union([z.string().max(10_000), z.number(), z.boolean()]));

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Reads the fields as stored on the node, keeping the ones that are usable. */
export function formFields(value: unknown): FormField[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_FORM_FIELDS).flatMap((item): FormField[] => {
    if (typeof item !== "object" || item === null) return [];
    const record = item as Record<string, unknown>;
    const type = (FORM_FIELD_TYPES as readonly string[]).includes(String(record.type)) ? record.type as FormFieldType : "string";
    const options = Array.isArray(record.options) ? [...new Set(record.options.map((option) => text(option, 100)).filter(Boolean))].slice(0, 30) : [];
    return [{ name: text(record.name, 40), label: text(record.label, 120), type, required: record.required === true, options }];
  });
}

/** The form a flow starts with, or null for a chat-input flow. */
export function startFormOf(flowData: Pick<FlowDefinition, "nodes">): StartForm | null {
  const start = flowData.nodes.find((node) => canonicalNodeKind(node) === "start");
  if (!start) return null;
  const config = nodeConfig(start);
  if (config.inputType !== "form") return null;
  return { title: text(config.formTitle, 120), description: text(config.formDescription, 1000), fields: formFields(config.formFields) };
}

/** Problems with a form's definition, for the flow validator. */
export function formDefinitionIssues(form: StartForm): string[] {
  const issues: string[] = [];
  if (!form.fields.length) issues.push("Start: add at least one form field.");
  const seen = new Set<string>();
  for (const [index, field] of form.fields.entries()) {
    const label = field.label || field.name || `field ${index + 1}`;
    if (!NAME.test(field.name)) issues.push(`Start: the form field "${label}" needs a name that starts with a letter and uses letters, digits or underscores.`);
    else if (seen.has(field.name)) issues.push(`Start: two form fields are named "${field.name}".`);
    seen.add(field.name);
    if (field.type === "options" && !field.options.length) issues.push(`Start: the form field "${label}" needs at least one option.`);
  }
  return issues;
}

export class FormError extends Error {}

/** Checks a caller's answers against the form and returns them typed. Unknown names are ignored. */
export function checkFormValues(form: StartForm, raw: Record<string, unknown>): FormValues {
  const values: FormValues = {};
  for (const field of form.fields) {
    const value = raw[field.name];
    const label = field.label || field.name;
    const empty = value === undefined || value === null || (typeof value === "string" && !value.trim());
    if (empty) {
      if (field.type === "boolean") { values[field.name] = false; continue; }
      if (field.required) throw new FormError(`Fill in ${label}`);
      continue;
    }
    if (field.type === "number") {
      const number = typeof value === "number" ? value : Number(String(value).trim());
      if (!Number.isFinite(number)) throw new FormError(`${label} must be a number`);
      values[field.name] = number;
    } else if (field.type === "boolean") {
      if (typeof value === "boolean") values[field.name] = value;
      else if (value === "true" || value === "false") values[field.name] = value === "true";
      else throw new FormError(`${label} must be true or false`);
    } else if (field.type === "options") {
      const choice = String(value);
      if (!field.options.includes(choice)) throw new FormError(`${label} must be one of: ${field.options.join(", ")}`);
      values[field.name] = choice;
    } else {
      values[field.name] = String(value).trim();
    }
  }
  return values;
}

/** The answers as the run's question: one "Label: value" line per field, which chat history also shows. */
export function formQuestion(form: StartForm, values: FormValues): string {
  return form.fields
    .filter((field) => Object.hasOwn(values, field.name))
    .map((field) => {
      const value = values[field.name];
      return `${field.label || field.name}: ${typeof value === "boolean" ? (value ? "Yes" : "No") : value}`;
    })
    .join("\n");
}
