import "server-only";

// Analytics providers (Phase 5): sends a finished run's trace to Langfuse and LangSmith, as set in the flow's
// Configuration > Analytics. Sending happens after the response, and a failure never affects the run: it is only
// recorded, so the Analytics tab can show whether the last trace arrived.

import { after } from "next/server";
import {
  ANALYTICS_DEFAULT_URL,
  analyticsHostAllowed,
  buildRunTrace,
  langfuseIngestionBody,
  langsmithBatchBody,
  type RunTrace,
} from "@/lib/agentflow/analytics";
import { ANALYTICS_PROVIDERS, CREDENTIAL_TYPES, type AnalyticsProvider } from "@/lib/agentflow/credential-types";
import type { FlowConfig } from "@/lib/agentflow/flow-config";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { limitedResponseText, publicFetch } from "@/lib/server/safe-outbound";
import { resolveCredentialSecrets } from "@/lib/server/workspace-resources";

export type AnalyticsStatus = { provider: AnalyticsProvider; ok: boolean; message: string; at: Date };

type StatusRecord = AnalyticsStatus & { workspaceId: string; flowId: string };

/** Swappable in tests. */
export const analyticsDeps = { fetch: publicFetch };

const SEND_TIMEOUT_MS = 10_000;

let indexes: Promise<void> | undefined;
async function statusCollection() {
  const collection = (await getDatabase()).collection<StatusRecord>("analytics_status");
  indexes ??= collection.createIndex({ workspaceId: 1, flowId: 1, provider: 1 }, { unique: true }).then(() => undefined);
  await indexes;
  return collection;
}

function allowedHosts(): string[] {
  return (process.env.OUTBOUND_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim()).filter(Boolean);
}

/** The provider's address from the credential, checked against the host rule. */
function providerUrl(provider: AnalyticsProvider, configured: string | undefined, path: string): string {
  const base = (configured?.trim() || ANALYTICS_DEFAULT_URL[provider]).replace(/\/+$/, "");
  let url: URL;
  try { url = new URL(`${base}${path}`); } catch { throw new AppError(`The ${CREDENTIAL_TYPES[provider].label} address is not valid`, 400); }
  if (url.protocol !== "https:") throw new AppError(`The ${CREDENTIAL_TYPES[provider].label} address must use https://`, 400);
  if (!analyticsHostAllowed(provider, url.hostname, allowedHosts())) {
    throw new AppError(`${url.hostname} is not a ${CREDENTIAL_TYPES[provider].label} cloud host. Add it to OUTBOUND_ALLOWED_HOSTS to send traces to it.`, 403);
  }
  return url.toString();
}

/** Sends one trace to one provider. Throws with a readable message when it is not accepted. */
export async function sendTrace(workspaceId: string, provider: AnalyticsProvider, settings: FlowConfig["analytics"][AnalyticsProvider], trace: RunTrace): Promise<void> {
  const label = CREDENTIAL_TYPES[provider].label;
  if (!settings.credentialId) throw new AppError(`Choose a ${label} credential`, 400);
  const credential = (await resolveCredentialSecrets(workspaceId, new Set([settings.credentialId])))[settings.credentialId];
  if (credential.provider !== provider) throw new AppError(`The selected credential is not a ${label} credential`, 400);
  const fields = credential.fields;

  let url: string;
  let headers: Record<string, string>;
  let body: unknown;
  if (provider === "langfuse") {
    url = providerUrl(provider, fields.baseUrl, "/api/public/ingestion");
    headers = { Authorization: `Basic ${Buffer.from(`${fields.publicKey}:${fields.secretKey}`).toString("base64")}` };
    body = langfuseIngestionBody(trace, { release: "release" in settings ? settings.release : undefined });
  } else {
    url = providerUrl(provider, fields.endpoint, "/runs/batch");
    headers = { "x-api-key": fields.apiKey };
    body = langsmithBatchBody(trace, { project: "project" in settings ? settings.project : undefined });
  }

  let response: Response;
  try {
    response = await analyticsDeps.fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(`Could not reach ${label}: ${error instanceof Error ? error.message : "network error"}`, 502);
  }
  const text = await limitedResponseText(response, 8_192).catch(() => "");
  if (response.status === 401 || response.status === 403) throw new AppError(`${label} refused the keys (${response.status}). Check the credential.`, 400);
  if (!response.ok) throw new AppError(`${label} answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`, 502);
  // Langfuse answers 207 with per-event errors when some events were rejected.
  if (provider === "langfuse" && response.status === 207) {
    try {
      const errors = (JSON.parse(text) as { errors?: { message?: string; error?: unknown }[] }).errors ?? [];
      if (errors.length) throw new AppError(`Langfuse rejected ${errors.length} event${errors.length === 1 ? "" : "s"}: ${String(errors[0].message ?? errors[0].error ?? "unknown reason").slice(0, 200)}`, 502);
    } catch (error) {
      if (error instanceof AppError) throw error;
    }
  }
}

async function recordStatus(workspaceId: string, flowId: string, provider: AnalyticsProvider, ok: boolean, message: string): Promise<void> {
  await (await statusCollection()).updateOne(
    { workspaceId, flowId, provider },
    { $set: { workspaceId, flowId, provider, ok, message: message.slice(0, 500), at: new Date() } },
    { upsert: true },
  ).catch(() => undefined);
}

/** The last result per provider for a flow, for the Analytics tab. */
export async function analyticsStatus(workspaceId: string, flowId: string): Promise<AnalyticsStatus[]> {
  const rows = await (await statusCollection()).find({ workspaceId, flowId }, { projection: { _id: 0, workspaceId: 0, flowId: 0 } }).toArray();
  return rows as AnalyticsStatus[];
}

export function analyticsEnabled(config: FlowConfig): boolean {
  return ANALYTICS_PROVIDERS.some((provider) => config.analytics?.[provider]?.enabled && config.analytics[provider].credentialId);
}

/** Sends the trace to every enabled provider and records each result. Never throws. */
export async function sendRunAnalytics(workspaceId: string, flowId: string, config: FlowConfig, trace: RunTrace): Promise<void> {
  await Promise.all(ANALYTICS_PROVIDERS.map(async (provider) => {
    const settings = config.analytics?.[provider];
    if (!settings?.enabled || !settings.credentialId) return;
    try {
      await sendTrace(workspaceId, provider, settings, trace);
      await recordStatus(workspaceId, flowId, provider, true, "Last trace accepted");
    } catch (error) {
      await recordStatus(workspaceId, flowId, provider, false, error instanceof Error ? error.message : "Could not send the trace");
    }
  }));
}

/** Runs work after the response is sent; outside a request (tests, scripts) it just starts it. */
export function inBackground(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task().catch(() => undefined);
  }
}

/** Sends a small sample trace now, so the owner can check a credential from the Analytics tab. */
export async function sendTestTrace(workspaceId: string, flowId: string, flowName: string, provider: AnalyticsProvider, settings: FlowConfig["analytics"][AnalyticsProvider]): Promise<void> {
  const now = new Date();
  const trace = buildRunTrace({
    flowId,
    flowName: `${flowName} (test trace)`,
    executionId: "test",
    chatId: "test",
    sessionId: "test",
    question: "Test trace from Agent Creator",
    answer: "If you can read this, traces from this flow arrive.",
    status: "FINISHED",
    startedAt: new Date(now.getTime() - 1200),
    endedAt: now,
    executed: [
      { nodeId: "start_0", nodeType: "start", label: "Start", status: "FINISHED", input: "Test trace from Agent Creator", startedAt: new Date(now.getTime() - 1200).toISOString(), elapsedMs: 5 },
      { nodeId: "directReply_0", nodeType: "directReply", label: "Reply", status: "FINISHED", output: "If you can read this, traces from this flow arrive.", startedAt: new Date(now.getTime() - 1000).toISOString(), elapsedMs: 900 },
    ],
  });
  try {
    await sendTrace(workspaceId, provider, settings, trace);
    await recordStatus(workspaceId, flowId, provider, true, "Test trace accepted");
  } catch (error) {
    await recordStatus(workspaceId, flowId, provider, false, error instanceof Error ? error.message : "Could not send the trace");
    throw error;
  }
}
