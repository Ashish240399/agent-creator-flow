// Shared by the document store UI, the upload APIs and the processing code. No server-only imports.

import { z } from "zod";

export const CODE_LANGUAGES = ["cpp", "go", "java", "js", "php", "proto", "python", "rst", "ruby", "rust", "scala", "swift", "latex", "html", "sol"] as const;

export const SPLITTER_TYPES = [
  { id: "recursive", label: "Recursive character", detail: "Splits on paragraphs, then lines, then words" },
  { id: "character", label: "Character", detail: "Splits on one separator" },
  { id: "token", label: "Token", detail: "Counts cl100k tokens instead of characters" },
  { id: "markdown", label: "Markdown", detail: "Keeps headings with their sections" },
  { id: "code", label: "Code", detail: "Splits on language constructs" },
  { id: "htmlToMarkdown", label: "HTML to Markdown", detail: "Converts HTML, then splits as Markdown" },
] as const;

export type SplitterType = (typeof SPLITTER_TYPES)[number]["id"];

export const splitterSchema = z.object({
  type: z.enum(["recursive", "character", "token", "markdown", "code", "htmlToMarkdown"]).default("recursive"),
  chunkSize: z.number().int().min(50).max(4000).default(1200),
  chunkOverlap: z.number().int().min(0).max(2000).default(180),
  separator: z.string().max(20).optional(),
  language: z.enum(CODE_LANGUAGES).optional(),
}).refine((value) => value.chunkOverlap < value.chunkSize, { message: "Chunk overlap must be smaller than chunk size", path: ["chunkOverlap"] });

export type SplitterConfig = z.infer<typeof splitterSchema>;

export const DEFAULT_SPLITTER: SplitterConfig = { type: "recursive", chunkSize: 1200, chunkOverlap: 180 };

export const LOADER_TYPES = [
  { id: "file", label: "File upload", detail: "PDF, DOCX, TXT, MD, CSV, JSON, JSONL or HTML up to 5 MB" },
  { id: "url", label: "Web page", detail: "Fetch one public page and read its text" },
  { id: "text", label: "Plain text", detail: "Paste text directly" },
] as const;

export type LoaderType = (typeof LOADER_TYPES)[number]["id"];

/** Metadata the loader adds by default; any of them can be omitted per loader. */
export const DEFAULT_METADATA_KEYS = ["source", "loader", "chunk"] as const;

const metadataValue = z.union([z.string().max(2000), z.number(), z.boolean()]);

export const loaderOptionsSchema = z.object({
  splitter: splitterSchema.default(DEFAULT_SPLITTER),
  metadata: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,59}$/), metadataValue).refine((value) => Object.keys(value).length <= 30, "At most 30 metadata keys").default({}),
  /** Default metadata keys to drop. "*" drops all of them. */
  omitMetadataKeys: z.array(z.string().max(60)).max(30).default([]),
  /** CSS selector for web pages; defaults to the whole body. */
  selector: z.string().max(200).optional(),
  /** none keeps chunks from earlier loads; incremental replaces this loader's changed chunks. */
  cleanup: z.enum(["none", "incremental"]).default("incremental"),
});

export type LoaderOptions = z.infer<typeof loaderOptionsSchema>;

export type StoreStatus = "EMPTY" | "SYNCING" | "UPSERTING" | "UPSERTED" | "STALE";
export type UpsertCounts = { added: number; updated: number; skipped: number; deleted: number };

/** Workspace storage quota used by the storage meter, matching an Atlas M0 cluster. */
export const STORAGE_LIMIT_BYTES = 512 * 1024 * 1024;
