import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AppError } from "@/lib/server/errors";

/** A standard HTTPS URL on a public DNS name: no IP literals, local names, ports or embedded credentials. */
export function publicHttpsUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new AppError("Enter a valid HTTPS URL", 400); }
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443") {
    throw new AppError("Remote tools require a standard HTTPS URL without embedded credentials", 400);
  }
  if (isIP(url.hostname) || url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname.endsWith(".local")) {
    throw new AppError("Remote tool hosts must use a public DNS name", 400);
  }
  return url;
}

/** Require an explicitly allowed public HTTPS host for every outbound request. */
export function remoteUrl(raw: string): URL {
  const url = publicHttpsUrl(raw);
  const allowed = (process.env.OUTBOUND_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(url.hostname.toLowerCase())) {
    throw new AppError(`Host ${url.hostname} is not in OUTBOUND_ALLOWED_HOSTS`, 403);
  }
  return url;
}

function publicAddress(address: string): boolean {
  if (address.includes(":")) {
    const lower = address.toLowerCase();
    if (lower.startsWith("::ffff:")) return lower.slice(7).includes(".") && publicAddress(lower.slice(7));
    return !(lower === "::" || lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb") || lower.startsWith("ff") || lower.startsWith("2001:db8:"));
  }
  const parts = address.split(".").map(Number);
  const [a, b] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a === 192 && b === 0);
}

export async function safeRemoteFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = remoteUrl(input instanceof Request ? input.url : String(input));
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => !publicAddress(entry.address))) throw new AppError("Remote tool host resolves to a restricted address", 403);
  const signal = AbortSignal.any([init?.signal ?? AbortSignal.timeout(30_000), AbortSignal.timeout(30_000)]);
  return fetch(input, { ...init, redirect: "error", cache: "no-store", signal });
}

/**
 * For hosts a workspace owner names on purpose, such as their identity provider: any public HTTPS host, no
 * allow-list, but never a private or local address and never a redirect.
 */
export async function publicFetch(raw: string, init?: RequestInit): Promise<Response> {
  const url = publicHttpsUrl(raw);
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => !publicAddress(entry.address))) throw new AppError("That host resolves to a restricted address", 403);
  return fetch(url, { ...init, redirect: "error", cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(15_000) });
}

export async function limitedResponseBytes(response: Response, maxBytes = 65_536): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new AppError("Remote response is too large", 502);
      parts.push(value);
    }
    return Buffer.concat(parts);
  } finally { await reader.cancel().catch(() => undefined); }
}

export async function limitedResponseText(response: Response, maxBytes = 65_536): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let output = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new AppError("Remote tool response is too large", 502);
      output += decoder.decode(value, { stream: true });
    }
    return output + decoder.decode();
  } finally { await reader.cancel().catch(() => undefined); }
}
