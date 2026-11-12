import "server-only";

import { AppError } from "@/lib/server/errors";
import type { LoaderInput } from "@/lib/server/document-stores";

const MAX_UPLOAD_BYTES = 5.5 * 1024 * 1024;

/** Reads a multipart body with a hard size cap, so a large upload never sits fully in memory unchecked. */
export async function readUploadForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) throw new AppError("Upload must use multipart form data", 400);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (!Number.isFinite(declared) || declared < 0 || declared > MAX_UPLOAD_BYTES) throw new AppError("Upload is too large", 413);
  if (!request.body) throw new AppError("Upload body is empty", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_UPLOAD_BYTES) throw new AppError("Upload is too large", 413);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return new Response(new Uint8Array(Buffer.concat(chunks)), { headers: { "content-type": contentType } }).formData();
}

function parseJsonField(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { throw new AppError(`${label} must be valid JSON`, 400); }
}

export type LoaderRequest = { input?: LoaderInput; options: Record<string, unknown>; fields: Record<string, unknown> };

/**
 * Accepts multipart form data (with a file) or JSON. Fields: loader (file, url, text), file, url, text, name,
 * options (JSON), or the shorthand splitter, metadata, omitMetadataKeys, chunkSize and chunkOverlap.
 */
export async function readLoaderRequest(request: Request): Promise<LoaderRequest> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  let fields: Record<string, unknown>;
  let file: File | undefined;
  if (contentType.startsWith("multipart/form-data")) {
    const form = await readUploadForm(request);
    fields = {};
    for (const [key, value] of form.entries()) {
      if (value instanceof File) { if (key === "file" || key === "files") file ??= value; }
      else fields[key] = value;
    }
  } else if (contentType.includes("application/json")) {
    const body: unknown = await request.json().catch(() => { throw new AppError("Request body must be valid JSON", 400); });
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new AppError("Request body must be a JSON object", 400);
    fields = body as Record<string, unknown>;
  } else {
    fields = {};
  }

  const options = { ...(parseJsonField(fields.options, "options") as Record<string, unknown> | undefined ?? {}) };
  const splitter = parseJsonField(fields.splitter, "splitter");
  if (splitter) options.splitter = splitter;
  else if (fields.chunkSize !== undefined || fields.chunkOverlap !== undefined) {
    options.splitter = { type: "recursive", chunkSize: Number(fields.chunkSize ?? 1200), chunkOverlap: Number(fields.chunkOverlap ?? 180) };
  }
  const metadata = parseJsonField(fields.metadata, "metadata");
  if (metadata) options.metadata = metadata;
  const omit = parseJsonField(fields.omitMetadataKeys, "omitMetadataKeys");
  if (omit) options.omitMetadataKeys = omit;
  if (typeof fields.selector === "string" && fields.selector) options.selector = fields.selector;
  if (fields.cleanup === "none" || fields.cleanup === "incremental") options.cleanup = fields.cleanup;

  const loader = typeof fields.loader === "string" ? fields.loader : file ? "file" : typeof fields.url === "string" ? "url" : typeof fields.text === "string" ? "text" : undefined;
  let input: LoaderInput | undefined;
  if (loader === "file") {
    if (!file) throw new AppError("Select a file to upload", 400);
    input = { loader: "file", file };
  } else if (loader === "url") {
    if (typeof fields.url !== "string" || !fields.url.trim()) throw new AppError("Enter a page URL", 400);
    input = { loader: "url", url: fields.url.trim() };
  } else if (loader === "text") {
    input = { loader: "text", name: typeof fields.name === "string" ? fields.name : "Pasted text", text: typeof fields.text === "string" ? fields.text : "" };
  } else if (loader !== undefined) {
    throw new AppError("Loader must be file, url or text", 400);
  }
  return { input, options, fields };
}
