// Per-flow deployment settings (PRD 11.2 and 11.3). Shared by the Configuration dialog and the prediction API.

import { z } from "zod";
import { canonicalNodeKind, nodeConfig } from "@/lib/agentflow/nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { FILE_EXTENSIONS } from "@/lib/agentflow/uploads";

/** Node parameters a flow owner can allow callers to override, by node kind. Scalars only. */
export const OVERRIDABLE_PARAMS: Record<string, { param: string; label: string }[]> = {
  agent: [{ param: "systemPrompt", label: "System instructions" }, { param: "model", label: "Model" }, { param: "temperature", label: "Temperature" }, { param: "maxTokens", label: "Max output tokens" }],
  llm: [{ param: "systemPrompt", label: "System instructions" }, { param: "model", label: "Model" }, { param: "temperature", label: "Temperature" }, { param: "maxTokens", label: "Max output tokens" }],
  conditionAgent: [{ param: "instructions", label: "Instructions" }, { param: "model", label: "Model" }],
  directReply: [{ param: "message", label: "Reply message" }],
  retriever: [{ param: "query", label: "Retriever query" }, { param: "topK", label: "Number of chunks" }],
  http: [{ param: "url", label: "URL" }, { param: "body", label: "Body" }],
};

const domainSchema = z.string().trim().min(1).max(253);

/** Only https links and images: the widget runs on other people's pages. */
const httpsUrl = z.string().trim().max(500).refine((value) => {
  try { return new URL(value).protocol === "https:" && value.startsWith("https://"); } catch { return false; }
}, "Use an https:// address");

export const flowConfigSchema = z.object({
  /** Assigning a key makes the prediction endpoint require Authorization: Bearer <key>. */
  apiKeyId: z.string().uuid().optional(),
  /** Without a key, outside callers are refused unless the owner makes the flow public. */
  isPublic: z.boolean().default(false),
  allowedDomains: z.array(domainSchema).max(50).default([]),
  allowedDomainsMessage: z.string().trim().max(500).default(""),
  rateLimit: z.object({
    enabled: z.boolean().default(false),
    limit: z.number().int().min(1).max(100_000).default(20),
    windowSeconds: z.number().int().min(1).max(86_400).default(60),
    message: z.string().trim().max(500).default(""),
  }).default({}),
  overrides: z.object({
    enabled: z.boolean().default(false),
    startState: z.boolean().default(false),
    /** Workspace variable names callers may override through overrideConfig.vars. */
    vars: z.array(z.string().max(60)).max(100).default([]),
    nodeParams: z.array(z.object({ nodeId: z.string().max(120), param: z.string().max(60) })).max(200).default([]),
  }).default({}),
  /** Documents people may attach in chat; their text is added to the prompt. Images are switched on per model node. */
  fileUpload: z.object({
    enabled: z.boolean().default(false),
    extensions: z.array(z.enum(FILE_EXTENSIONS)).max(FILE_EXTENSIONS.length).default(["pdf", "docx", "txt", "md", "csv", "json"]),
  }).default({}),
  /** Suggested next questions after each answer, written by one of the flow's Agent or LLM nodes. */
  followUpPrompts: z.object({
    enabled: z.boolean().default(false),
    /** The Agent or LLM node whose model and key write them. Empty means the first one. */
    nodeId: z.string().max(120).default(""),
    instructions: z.string().trim().max(1000).default(""),
  }).default({}),
  /** Send each run as a trace, with a span per step, to Langfuse and/or LangSmith (Phase 5). */
  analytics: z.object({
    langfuse: z.object({
      enabled: z.boolean().default(false),
      credentialId: z.string().max(80).default(""),
      /** Langfuse "release" on each trace, for example a version name. */
      release: z.string().trim().max(80).default(""),
    }).default({}),
    langsmith: z.object({
      enabled: z.boolean().default(false),
      credentialId: z.string().max(80).default(""),
      /** LangSmith project the runs go to. Empty means "default". */
      project: z.string().trim().max(120).default(""),
    }).default({}),
  }).default({}),
  starterPrompts: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
  chatFeedback: z.boolean().default(false),
  /** Defaults for the agentstudio widget and the public chatbot page. The embed code can override them. */
  chatbot: z.object({
    title: z.string().trim().max(80).default(""),
    welcomeMessage: z.string().trim().max(1000).default(""),
    placeholder: z.string().trim().max(120).default(""),
    primaryColor: z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/), z.literal("")]).default(""),
    /** A line under the composer, for example your company name, optionally linked. */
    footerText: z.string().trim().max(120).default(""),
    footerLink: z.union([httpsUrl, z.literal("")]).default(""),
    showPoweredBy: z.boolean().default(true),
    /** An image for the popup's launcher button instead of the chat icon. */
    launcherIconUrl: z.union([httpsUrl, z.literal("")]).default(""),
  }).default({}),
});

export type FlowConfig = z.infer<typeof flowConfigSchema>;

/** Settings for one analytics provider. */
export type AnalyticsSettings = FlowConfig["analytics"]["langfuse"];

export const DEFAULT_FLOW_CONFIG: FlowConfig = flowConfigSchema.parse({});

/** Reads a stored config, falling back to defaults for anything missing or invalid. */
export function readFlowConfig(value: unknown): FlowConfig {
  const parsed = flowConfigSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : DEFAULT_FLOW_CONFIG;
}

/** "Example.com", "https://example.com/" and "https://example.com:443" all become "https://example.com". */
export function normalizeOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** True when the request's Origin header is allowed by the flow's domain list. An empty list allows any origin. */
export function originAllowed(config: Pick<FlowConfig, "allowedDomains">, origin: string | null | undefined): boolean {
  if (!config.allowedDomains.length) return true;
  const actual = origin ? normalizeOrigin(origin) : null;
  if (!actual) return false;
  return config.allowedDomains.some((domain) => normalizeOrigin(domain) === actual);
}

/**
 * Whether the allowed-domains list lets a request through (PRD 11.3).
 * The list guards browser callers, which always send Origin on cross-site requests.
 * A request with no Origin that carried the flow's valid API key comes from a server,
 * so the list does not apply to it: anyone with the key could send any Origin anyway.
 */
export function domainCheckPasses(
  config: Pick<FlowConfig, "allowedDomains">,
  origin: string | null | undefined,
  context: { sameOrigin: boolean; apiKeyVerified: boolean },
): boolean {
  if (originAllowed(config, origin) || context.sameOrigin) return true;
  return context.apiKeyVerified && !origin;
}

type OverrideInput = { vars?: Record<string, unknown>; startState?: Record<string, unknown> } & Record<string, unknown>;

export type AppliedOverrides = {
  flowData: FlowDefinition;
  vars: Record<string, string>;
  startState: Record<string, string>;
  /** Keys the caller sent that were not allowed and so were ignored. */
  ignored: string[];
};

const scalar = (value: unknown): value is string | number | boolean => typeof value === "string" || typeof value === "number" || typeof value === "boolean";

/**
 * Applies a caller's overrideConfig to a copy of the flow. Only parameters on the owner's allow-list change;
 * everything else is ignored, as the PRD requires. A bare value applies to every allowed node with that parameter;
 * an object keyed by node ID targets single nodes.
 */
export function applyOverrides(flowData: FlowDefinition, input: OverrideInput | undefined, config: FlowConfig, trusted = false): AppliedOverrides {
  const result: AppliedOverrides = { flowData, vars: {}, startState: {}, ignored: [] };
  if (!input) return result;
  const allowAll = trusted;
  const rules = config.overrides;
  const enabled = allowAll || rules.enabled;

  for (const [key, value] of Object.entries(input.startState ?? {})) {
    if (enabled && (allowAll || rules.startState) && scalar(value)) result.startState[key] = String(value);
    else result.ignored.push(`startState.${key}`);
  }
  for (const [key, value] of Object.entries(input.vars ?? {})) {
    if (enabled && (allowAll || rules.vars.includes(key)) && scalar(value)) result.vars[key] = String(value);
    else result.ignored.push(`vars.${key}`);
  }

  const nodes = flowData.nodes.map((node) => ({ ...node, data: { ...node.data, config: { ...nodeConfig(node) } } }));
  const allowed = (nodeId: string, param: string) => allowAll || rules.nodeParams.some((rule) => rule.nodeId === nodeId && rule.param === param);
  for (const [param, value] of Object.entries(input)) {
    if (param === "vars" || param === "startState" || param === "sessionId") continue;
    let applied = false;
    const targets: [string, unknown][] = typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.entries(value as Record<string, unknown>)
      : nodes.map((node) => [node.id, value]);
    for (const [nodeId, nodeValue] of targets) {
      const node = nodes.find((candidate) => candidate.id === nodeId);
      if (!node || !scalar(nodeValue)) continue;
      const kind = canonicalNodeKind(node);
      if (!OVERRIDABLE_PARAMS[kind]?.some((item) => item.param === param)) continue;
      if (!enabled || !allowed(nodeId, param)) continue;
      (node.data.config as Record<string, unknown>)[param] = nodeValue;
      applied = true;
    }
    if (!applied) result.ignored.push(param);
  }
  result.flowData = { ...flowData, nodes };
  return result;
}

/**
 * The caller's IP for rate limiting. With TRUSTED_PROXY_COUNT proxies in front of the app, the address that the
 * outermost trusted proxy saw is used; with none, forwarding headers are not trusted at all.
 */
export function clientIp(headers: Headers, trustedProxyCount: number): string {
  if (trustedProxyCount > 0) {
    const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    const index = chain.length - trustedProxyCount;
    if (index >= 0 && chain[index]) return chain[index];
    const real = headers.get("x-real-ip")?.trim();
    if (real) return real;
  }
  return "direct";
}
