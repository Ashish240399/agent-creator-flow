import "server-only";

import type { HttpNodeRequest } from "@/lib/agentflow/engine";
import { AppError } from "@/lib/server/errors";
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
  if (!response.ok) throw new AppError(`HTTP node returned ${response.status}`, 502);
  if (input.responseType === "base64") return bytes.toString("base64");
  const text = bytes.toString("utf8");
  if (input.responseType === "text") return text;
  // JSON is the default; a body that is not JSON is returned as text so it stays usable.
  try { return JSON.stringify(JSON.parse(text)); } catch { return text; }
}
