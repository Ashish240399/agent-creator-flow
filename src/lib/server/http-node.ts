import "server-only";

import { AppError } from "@/lib/server/errors";
import { limitedResponseText, safeRemoteFetch } from "@/lib/server/safe-outbound";

export type HttpNodeRequest = { url: string; method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; headers: Record<string, string>; body?: string };

export async function executeHttpNode(input: HttpNodeRequest): Promise<string> {
  const response = await safeRemoteFetch(input.url, {
    method: input.method,
    headers: input.headers,
    ...(input.method !== "GET" && input.method !== "DELETE" && input.body ? { body: input.body } : {}),
  });
  const text = await limitedResponseText(response);
  if (!response.ok) throw new AppError(`HTTP node returned ${response.status}`, 502);
  return text;
}
