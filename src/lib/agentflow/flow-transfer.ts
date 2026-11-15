import { z } from "zod";
import { normalizeCategories } from "@/lib/agentflow/flow-categories";
import { FlowDefinitionSchema, type FlowDefinition, type FlowRecord } from "@/lib/agentflow/types";

/** Identifies a file written by "Export JSON". Bump the version if the shape changes. */
export const FLOW_EXPORT_FORMAT = "agent-creator-flow";
export const FLOW_EXPORT_VERSION = 1;
/** Import files larger than this are refused before parsing. */
export const MAX_FLOW_IMPORT_BYTES = 2_000_000;
export const MAX_FLOW_NAME_LENGTH = 80;

export type FlowExport = {
  format: typeof FLOW_EXPORT_FORMAT;
  version: typeof FLOW_EXPORT_VERSION;
  exportedAt: string;
  name: string;
  kind: "agentflow" | "assistant";
  description?: string;
  categories?: string[];
  flowData: FlowDefinition;
};

export type FlowImport = {
  name: string;
  kind: "agentflow" | "assistant";
  description?: string;
  categories?: string[];
  flowData: FlowDefinition;
};

/** Keys whose values point at a workspace secret. They are never written to, or read from, a file. */
const SECRET_REFERENCE_KEYS = new Set(["credentialId"]);

/**
 * Returns a deep copy with every credential reference removed, at any depth.
 * A credential belongs to one workspace, so the person importing must pick their own;
 * the validator asks for it.
 */
export function stripCredentialReferences<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripCredentialReferences(item)) as T;
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_REFERENCE_KEYS.has(key)) continue;
    result[key] = stripCredentialReferences(item);
  }
  return result as T;
}

/** The file "Export JSON" downloads. Deployment settings (API key, domains, rate limit) stay behind. */
export function buildFlowExport(flow: Pick<FlowRecord, "name" | "kind" | "description" | "categories" | "flowData">, now = new Date()): FlowExport {
  return {
    format: FLOW_EXPORT_FORMAT,
    version: FLOW_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    name: flow.name,
    kind: flow.kind ?? "agentflow",
    ...(flow.description ? { description: flow.description } : {}),
    ...(flow.categories?.length ? { categories: flow.categories } : {}),
    flowData: stripCredentialReferences(flow.flowData),
  };
}

/** A safe file name for the download, keeping letters, digits, spaces, dashes and underscores. */
export function flowExportFileName(name: string): string {
  const base = name.normalize("NFKD").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60);
  return `${base || "flow"}.json`;
}

/** Keeps a name within the limit and trims it. */
export function clampFlowName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, MAX_FLOW_NAME_LENGTH).trim();
}

/** "Support agent" -> "Support agent (copy)", then "(copy 2)" and so on, avoiding names already taken. */
export function copyName(name: string, taken: Iterable<string> = []): string {
  const used = new Set(Array.from(taken, (item) => item.toLowerCase()));
  const stem = clampFlowName(name.replace(/\s*\(copy(?: \d+)?\)$/i, "")) || "Untitled flow";
  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? " (copy)" : ` (copy ${index})`;
    const candidate = `${stem.slice(0, MAX_FLOW_NAME_LENGTH - suffix.length).trim()}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem.slice(0, MAX_FLOW_NAME_LENGTH - 7).trim()} (copy)`;
}

const exportFileSchema = z.object({
  format: z.literal(FLOW_EXPORT_FORMAT),
  version: z.number().int(),
  name: z.string().optional(),
  kind: z.enum(["agentflow", "assistant"]).optional(),
  description: z.string().max(500).optional(),
  categories: z.array(z.string()).max(50).optional().catch(undefined),
  flowData: z.unknown(),
});

export class FlowImportError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "FlowImportError";
  }
}

/**
 * Reads an import file: either our export format, or a bare { nodes, edges } graph.
 * The file is untrusted: it is size-checked, validated against the flow schema,
 * and stripped of credential references again.
 */
export function parseFlowImport(text: string, fallbackName = "Imported flow"): FlowImport {
  if (new TextEncoder().encode(text).length > MAX_FLOW_IMPORT_BYTES) throw new FlowImportError("The file is larger than 2 MB", 413);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new FlowImportError("The file is not valid JSON"); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new FlowImportError("The file does not contain a flow");

  let name = fallbackName;
  let kind: FlowImport["kind"] = "agentflow";
  let description: string | undefined;
  let categories: string[] = [];
  let graph: unknown = raw;

  if ("format" in raw) {
    const file = exportFileSchema.safeParse(raw);
    if (!file.success) throw new FlowImportError("This is not an Agent Creator flow file");
    if (file.data.version > FLOW_EXPORT_VERSION) throw new FlowImportError(`This file was made by a newer version (format ${file.data.version}). Update the app, then import it again.`);
    name = file.data.name?.trim() || fallbackName;
    kind = file.data.kind ?? "agentflow";
    description = file.data.description?.trim() || undefined;
    categories = normalizeCategories(file.data.categories ?? []);
    graph = file.data.flowData;
  }

  const parsed = FlowDefinitionSchema.safeParse(graph);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (at ${issue.path.join(".")})` : "";
    throw new FlowImportError(`The flow in this file is not valid${where}: ${issue?.message ?? "unknown problem"}`);
  }
  if (!parsed.data.nodes.length) throw new FlowImportError("The flow in this file has no nodes");

  return {
    name: clampFlowName(name) || clampFlowName(fallbackName) || "Imported flow",
    kind,
    ...(description ? { description: description.slice(0, 500) } : {}),
    ...(categories.length ? { categories } : {}),
    flowData: stripCredentialReferences(parsed.data),
  };
}
