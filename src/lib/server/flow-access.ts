import "server-only";

import { clientIp, domainCheckPasses, originAllowed, readFlowConfig, type FlowConfig } from "@/lib/agentflow/flow-config";
import { can, type Permission } from "@/lib/agentflow/permissions";
import type { FlowRecord } from "@/lib/agentflow/types";
import { bearerToken, verifyFlowApiKey } from "@/lib/server/api-keys";
import { AppError } from "@/lib/server/errors";
import { getFlowById } from "@/lib/server/flows";
import { hitRateLimit } from "@/lib/server/rate-limit";
import { getSession } from "@/lib/server/session";

export type FlowAccess = {
  flow: FlowRecord;
  config: FlowConfig;
  workspaceId: string;
  /** True for the flow owner's own signed-in session (the test chat). */
  internal: boolean;
  /** Headers to add to every response, including errors. */
  corsHeaders: Record<string, string>;
};

/** Raised with the CORS headers attached, so browsers can read the error. */
export class FlowAccessError extends AppError {
  constructor(message: string, status: number, public readonly headers: Record<string, string> = {}) {
    super(message, status);
  }
}

function corsHeadersFor(origin: string | null): Record<string, string> {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/**
 * Decides whether a request may use a flow (PRD 11.3):
 * - The owner's signed-in session always may, with no domain or rate limits.
 * - Otherwise a flow with an assigned API key needs that key as a bearer token (401 if missing or wrong).
 * - A flow with no key is refused unless the owner made it public.
 * - Allowed domains are checked against the Origin header (403). A request with a valid key and no
 *   Origin is a server, not a browser, so the domain list does not apply to it.
 * - Then the per-flow, per-IP rate limit (429).
 */
export async function authorizeFlowRequest(request: Request, flowId: string, options: { rateLimit?: boolean } = {}): Promise<FlowAccess> {
  const flow = await getFlowById(flowId);
  if (!flow) throw new AppError("Flow not found", 404);
  const config = readFlowConfig(flow.config);

  const session = await getSession();
  // A member who may run flows uses the test chat as the owner would. Viewers are treated like any outside caller.
  if (session && session.workspaceId === flow.workspaceId && can(session.role, "flows:run")) {
    return { flow, config, workspaceId: flow.workspaceId, internal: true, corsHeaders: {} };
  }

  const origin = request.headers.get("origin");
  // The app's own pages (the public chatbot page) are always allowed; the list guards other sites.
  const allowedOrigin = originAllowed(config, origin) || sameOrigin(request, origin);
  const corsHeaders = allowedOrigin ? corsHeadersFor(origin) : {};

  let apiKeyVerified = false;
  if (config.apiKeyId) {
    if (!await verifyFlowApiKey(flow.workspaceId, config.apiKeyId, bearerToken(request))) {
      throw new FlowAccessError("Missing or invalid API key", 401, corsHeaders);
    }
    apiKeyVerified = true;
  } else if (!config.isPublic) {
    throw new FlowAccessError("This flow is private. Assign an API key to it, or make it public, in its Configuration.", 401, corsHeaders);
  }

  if (!domainCheckPasses(config, origin, { sameOrigin: sameOrigin(request, origin), apiKeyVerified })) {
    throw new FlowAccessError(config.allowedDomainsMessage || "This domain is not allowed to use this flow", 403);
  }

  if (options.rateLimit && config.rateLimit.enabled) {
    const ip = clientIp(request.headers, Number(process.env.TRUSTED_PROXY_COUNT ?? 0) || 0);
    const { allowed, retryAfterSeconds } = await hitRateLimit(`prediction:${flow.id}:${ip}`, config.rateLimit.limit, config.rateLimit.windowSeconds);
    if (!allowed) {
      throw new FlowAccessError(config.rateLimit.message || "Too many requests. Please try again later.", 429, { ...corsHeaders, "Retry-After": String(retryAfterSeconds) });
    }
  }

  return { flow, config, workspaceId: flow.workspaceId, internal: false, corsHeaders };
}

/**
 * For APIs that read or delete stored conversations: the owner's own session, or the flow's API key.
 * Being public is not enough, because anyone could then read everyone's chats. Server-to-server only: no CORS.
 */
export async function authorizeFlowOwnerRequest(request: Request, flowId: string, permission: Permission = "workspace:read"): Promise<{ flow: FlowRecord; workspaceId: string }> {
  const flow = await getFlowById(flowId);
  if (!flow) throw new AppError("Flow not found", 404);
  const session = await getSession();
  if (session && session.workspaceId === flow.workspaceId) {
    if (!can(session.role, permission)) throw new AppError(`Your role (${session.role}) can't do this in this workspace`, 403);
    return { flow, workspaceId: flow.workspaceId };
  }
  const config = readFlowConfig(flow.config);
  if (!config.apiKeyId) throw new AppError("Assign an API key to this flow in its Configuration to use this API", 401);
  if (!await verifyFlowApiKey(flow.workspaceId, config.apiKeyId, bearerToken(request))) throw new AppError("Missing or invalid API key", 401);
  return { flow, workspaceId: flow.workspaceId };
}

/** True when a browser request comes from this app's own host. Browsers always send the real Host. */
export function sameOrigin(request: Request, origin: string | null): boolean {
  if (!origin) return false;
  try {
    const host = request.headers.get("host") ?? new URL(request.url).host;
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/** Answers a CORS preflight for a flow, allowing only origins on the flow's domain list. */
export async function preflightResponse(request: Request, flowId: string): Promise<Response> {
  const flow = await getFlowById(flowId);
  const origin = request.headers.get("origin");
  if (!flow || !originAllowed(readFlowConfig(flow.config), origin)) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: corsHeadersFor(origin) });
}

/** Adds headers to a response without losing its body or status. */
export function withHeaders(response: Response, headers: Record<string, string>): Response {
  if (!Object.keys(headers).length) return response;
  const merged = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) merged.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}
