import "server-only";

import type { HttpNodeRequest } from "@/lib/agentflow/engine";
import { formatHttpResponse } from "@/lib/agentflow/http-response";
import { limitedResponseBytes, safeRemoteFetch } from "@/lib/server/safe-outbound";

export type { HttpNodeRequest };

/** Runs an HTTP node request against an allowlisted public host and formats the response. */
export async function executeHttpNode(input: HttpNodeRequest): Promise<string> {
  const response = await safeRemoteFetch(input.url, {
    method: input.method,
    headers: input.headers,
    ...(input.method !== "GET" && input.body !== undefined ? { body: input.body } : {}),
  });
  const bytes = await limitedResponseBytes(response, 1_048_576);
  return formatHttpResponse({ status: response.status, ok: response.ok, bytes }, input);
}
