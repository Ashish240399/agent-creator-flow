// Text splitting, metadata and chunk hashing. Pure functions shared by the API and tests.

import { createHash } from "node:crypto";
import { CharacterTextSplitter, MarkdownTextSplitter, RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";
import TurndownService from "turndown";
import { DEFAULT_METADATA_KEYS, type LoaderOptions, type LoaderType, type SplitterConfig } from "@/lib/agentflow/document-config";

export type ProcessedChunk = { text: string; metadata: Record<string, string | number | boolean>; hash: string };

let encoder: Tiktoken | undefined;

function tokenSplit(text: string, size: number, overlap: number): string[] {
  encoder ??= new Tiktoken(cl100k);
  const tokens = encoder.encode(text);
  const chunks: string[] = [];
  for (let start = 0; start < tokens.length; start += size - overlap) {
    const piece = encoder.decode(tokens.slice(start, start + size)).trim();
    if (piece) chunks.push(piece);
    if (start + size >= tokens.length) break;
  }
  return chunks;
}

export function htmlToMarkdown(html: string): string {
  const service = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
  service.remove(["script", "style", "noscript", "iframe"]);
  return service.turndown(html);
}

/** Splits text with the configured splitter. HTML-to-Markdown expects the raw HTML. */
export async function splitText(text: string, config: SplitterConfig): Promise<string[]> {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];
  const { chunkSize, chunkOverlap } = config;
  let pieces: string[];
  switch (config.type) {
    case "token":
      pieces = tokenSplit(normalized, chunkSize, chunkOverlap);
      break;
    case "character":
      pieces = await new CharacterTextSplitter({ chunkSize, chunkOverlap, separator: config.separator ? config.separator.replace(/\\n/g, "\n") : "\n\n" }).splitText(normalized);
      break;
    case "markdown":
      pieces = await new MarkdownTextSplitter({ chunkSize, chunkOverlap }).splitText(normalized);
      break;
    case "htmlToMarkdown":
      pieces = await new MarkdownTextSplitter({ chunkSize, chunkOverlap }).splitText(htmlToMarkdown(normalized));
      break;
    case "code":
      pieces = await RecursiveCharacterTextSplitter.fromLanguage(config.language ?? "js", { chunkSize, chunkOverlap }).splitText(normalized);
      break;
    default:
      pieces = await new RecursiveCharacterTextSplitter({ chunkSize, chunkOverlap }).splitText(normalized);
  }
  return pieces.map((piece) => piece.trim()).filter(Boolean);
}

/** Stable hash of a chunk's text and metadata, used by the record manager to skip unchanged chunks. */
export function chunkHash(text: string, metadata: Record<string, unknown>): string {
  const ordered = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "chunk").sort(([a], [b]) => a.localeCompare(b)));
  return createHash("sha256").update(text).update("\u0000").update(JSON.stringify(ordered)).digest("hex");
}

/** Splits loaded text into chunks with default and custom metadata. */
export async function buildChunks(text: string, source: { name: string; loader: LoaderType }, options: Pick<LoaderOptions, "splitter" | "metadata" | "omitMetadataKeys">): Promise<ProcessedChunk[]> {
  const pieces = await splitText(text, options.splitter);
  const omitAll = options.omitMetadataKeys.includes("*");
  const omit = new Set(options.omitMetadataKeys);
  return pieces.map((piece, index) => {
    const defaults: Record<string, string | number> = { source: source.name, loader: source.loader, chunk: index + 1 };
    const metadata: Record<string, string | number | boolean> = {};
    for (const key of DEFAULT_METADATA_KEYS) if (!omitAll && !omit.has(key)) metadata[key] = defaults[key];
    Object.assign(metadata, options.metadata);
    return { text: piece, metadata, hash: chunkHash(piece, metadata) };
  });
}

export type RecordPlan = { add: ProcessedChunk[]; keep: { hash: string; index: number }[]; deleteHashes: string[]; skipped: number };

/**
 * Record manager. Compares the new chunks of one source with the hashes already stored for it.
 * Unchanged chunks are skipped; with incremental cleanup, stored chunks missing from the new load are deleted.
 */
export function planRecords(existingHashes: string[], incoming: ProcessedChunk[], cleanup: "none" | "incremental"): RecordPlan {
  const stored = new Set(existingHashes);
  const seen = new Set<string>();
  const add: ProcessedChunk[] = [];
  const keep: { hash: string; index: number }[] = [];
  let skipped = 0;
  incoming.forEach((chunk, index) => {
    if (seen.has(chunk.hash)) { skipped += 1; return; }
    seen.add(chunk.hash);
    if (stored.has(chunk.hash)) { keep.push({ hash: chunk.hash, index }); skipped += 1; }
    else add.push(chunk);
  });
  const deleteHashes = cleanup === "incremental" ? existingHashes.filter((hash) => !seen.has(hash)) : [];
  return { add, keep, deleteHashes, skipped };
}
