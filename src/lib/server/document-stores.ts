import "server-only";

import { randomUUID } from "node:crypto";
import { load as loadHtml } from "cheerio";
import { OpenAIEmbeddings } from "@langchain/openai";
import mammoth from "mammoth";
import { GridFSBucket, ObjectId } from "mongodb";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import { loaderOptionsSchema, STORAGE_LIMIT_BYTES, type LoaderOptions, type LoaderType, type StoreStatus, type UpsertCounts } from "@/lib/agentflow/document-config";
import { buildChunks, chunkHash, planRecords, type ProcessedChunk } from "@/lib/agentflow/document-processing";
import { serverModelKeysAllowed } from "@/lib/server/model-keys";
import { scoreDocumentChunk } from "@/lib/agentflow/document-text";
import { AppError } from "@/lib/server/errors";
import { enqueueJob } from "@/lib/server/jobs";
import { getDatabase } from "@/lib/server/mongo";
import { limitedResponseBytes, safeRemoteFetch } from "@/lib/server/safe-outbound";
import { resolveCredentialSecrets } from "@/lib/server/workspace-resources";

export const storeInputSchema = z.object({ name: z.string().trim().min(1).max(100), description: z.string().trim().max(2000).default(""), semantic: z.boolean().default(true), credentialId: z.string().uuid().optional() });

export type DocumentStore = { id: string; workspaceId: string; name: string; description: string; semantic: boolean; credentialId?: string; chunkCount: number; lastUpsertAt?: Date; createdAt: Date; updatedAt: Date };
export type DocumentStoreView = DocumentStore & { status: StoreStatus; documentCount: number };

type LoaderSource = { fileId?: string; url?: string; text?: string };
/** A loader: one source (file, page or text) with its splitter and metadata settings. */
export type StoreDocument = {
  id: string; workspaceId: string; storeId: string; name: string; mimeType: string; size: number; chunkCount: number; createdAt: Date;
  loader?: LoaderType; source?: LoaderSource; options?: LoaderOptions;
  status?: "SYNC" | "SYNCING" | "ERROR"; error?: string; lastResult?: UpsertCounts; updatedAt?: Date;
};
export type DocumentChunk = { id: string; workspaceId: string; storeId: string; documentId: string; name: string; index: number; text: string; metadata?: Record<string, unknown>; hash?: string; vector?: number[]; createdAt: Date; updatedAt?: Date };
export type RetrievedChunk = Pick<DocumentChunk, "storeId" | "documentId" | "name" | "index" | "text" | "metadata"> & { id?: string; score: number };
export type UpsertHistoryEntry = { id: string; workspaceId: string; storeId: string; documentId?: string; documentName?: string; action: "process" | "refresh" | "api"; counts: UpsertCounts; splitter?: LoaderOptions["splitter"]; at: Date };

export type LoaderInput =
  | { loader: "file"; file: File }
  | { loader: "url"; url: string }
  | { loader: "text"; name: string; text: string };

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_CHUNKS = 500;
const MAX_TEXT_CHARS = 2_000_000;
let indexPromise: Promise<void> | undefined;
let vectorIndexPromise: Promise<void> | undefined;

async function collections() {
  const db = await getDatabase();
  const stores = db.collection<DocumentStore>("document_stores");
  const documents = db.collection<StoreDocument>("store_documents");
  const chunks = db.collection<DocumentChunk>("document_chunks");
  const history = db.collection<UpsertHistoryEntry>("upsert_history");
  indexPromise ??= Promise.all([
    stores.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    documents.createIndex({ workspaceId: 1, storeId: 1 }),
    chunks.createIndex({ workspaceId: 1, storeId: 1, documentId: 1, index: 1 }, { unique: true }),
    chunks.createIndex({ workspaceId: 1, storeId: 1, documentId: 1, hash: 1 }),
    history.createIndex({ workspaceId: 1, storeId: 1, at: -1 }),
  ]).then(() => undefined).catch((error) => { indexPromise = undefined; throw error; });
  await indexPromise;
  return { db, stores, documents, chunks, history, files: new GridFSBucket(db, { bucketName: "store_files" }) };
}

async function embeddingModel(store: DocumentStore): Promise<OpenAIEmbeddings> {
  const credential = store.credentialId ? (await resolveCredentialSecrets(store.workspaceId, new Set([store.credentialId])))[store.credentialId] : undefined;
  const apiKey = credential?.apiKey || (serverModelKeysAllowed() ? process.env.OPENAI_API_KEY?.trim() : undefined);
  if (!apiKey) throw new AppError("Semantic search needs your own OpenAI API key. Add it in Credentials and select it on this store.", 400);
  return new OpenAIEmbeddings({ apiKey, model: "text-embedding-3-small", dimensions: 1536, batchSize: 50 });
}

async function embed(store: DocumentStore, texts: string[]): Promise<number[][]> {
  if (!store.semantic || !texts.length) return [];
  let vectors: number[][];
  try { vectors = await (await embeddingModel(store)).embedDocuments(texts); }
  catch (error) { if (error instanceof AppError) throw error; throw new AppError("Could not embed the document. Check the OpenAI credential and account limits.", 502); }
  if (vectors.length !== texts.length || vectors.some((vector) => vector.length !== 1536)) throw new AppError("Embedding provider returned an unexpected vector shape", 502);
  // Atlas builds this index asynchronously; lexical retrieval remains available until it is ready.
  await ensureVectorIndex().catch(() => undefined);
  return vectors;
}

async function ensureVectorIndex() {
  const { chunks } = await collections();
  vectorIndexPromise ??= chunks.createSearchIndex({
    name: "document_chunks_vector",
    type: "vectorSearch",
    definition: { fields: [
      { type: "vector", path: "vector", numDimensions: 1536, similarity: "cosine" },
      { type: "filter", path: "workspaceId" }, { type: "filter", path: "storeId" },
    ] },
  }).then(() => undefined).catch((error) => { vectorIndexPromise = undefined; throw error; });
  await vectorIndexPromise;
}

function storeStatus(store: DocumentStore, documents: Pick<StoreDocument, "status">[]): StoreStatus {
  if (!documents.length) return "EMPTY";
  if (documents.some((item) => item.status === "SYNCING")) return "UPSERTING";
  if (documents.some((item) => item.status === "ERROR")) return "STALE";
  return store.chunkCount ? "UPSERTED" : "STALE";
}

async function withStatus(store: DocumentStore): Promise<DocumentStoreView> {
  const { documents } = await collections();
  const docs = await documents.find({ workspaceId: store.workspaceId, storeId: store.id }, { projection: { status: 1 } }).toArray();
  return { ...store, status: storeStatus(store, docs), documentCount: docs.length };
}

export async function listDocumentStores(workspaceId: string): Promise<DocumentStoreView[]> {
  const { stores } = await collections();
  return Promise.all((await stores.find({ workspaceId }).sort({ updatedAt: -1 }).toArray()).map(withStatus));
}

export async function getDocumentStore(workspaceId: string, id: string): Promise<DocumentStore> {
  const store = await (await collections()).stores.findOne({ workspaceId, id });
  if (!store) throw new AppError("Document store not found", 404);
  return store;
}

export async function describeDocumentStore(workspaceId: string, id: string): Promise<DocumentStoreView & { usedBy: { id: string; name: string }[] }> {
  const store = await getDocumentStore(workspaceId, id);
  const { db } = await collections();
  const usedBy = await db.collection<{ id: string; name: string }>("flows").find({ workspaceId, "flowData.nodes.data.config.storeIds": id }, { projection: { _id: 0, id: 1, name: 1 } }).limit(50).toArray();
  return { ...(await withStatus(store)), usedBy };
}

/** Database size against the free-tier quota, for the storage meter. */
export async function storageUsage(): Promise<{ usedBytes: number; limitBytes: number }> {
  const { db } = await collections();
  try {
    const stats = await db.command({ dbStats: 1, scale: 1 });
    return { usedBytes: Number(stats.dataSize ?? 0) + Number(stats.indexSize ?? 0), limitBytes: STORAGE_LIMIT_BYTES };
  } catch {
    return { usedBytes: 0, limitBytes: STORAGE_LIMIT_BYTES };
  }
}

export async function createDocumentStore(workspaceId: string, input: z.infer<typeof storeInputSchema>): Promise<DocumentStore> {
  const now = new Date();
  if (input.semantic && !input.credentialId && !serverModelKeysAllowed()) {
    throw new AppError("Choose your OpenAI credential for semantic search, or turn semantic search off", 400);
  }
  const store: DocumentStore = { id: randomUUID(), workspaceId, name: input.name, description: input.description, semantic: input.semantic, ...(input.credentialId ? { credentialId: input.credentialId } : {}), chunkCount: 0, createdAt: now, updatedAt: now };
  if (store.credentialId) await resolveCredentialSecrets(workspaceId, new Set([store.credentialId]));
  await (await collections()).stores.insertOne(store);
  return store;
}

export async function updateDocumentStore(workspaceId: string, id: string, input: z.infer<typeof storeInputSchema>): Promise<DocumentStore> {
  const current = await getDocumentStore(workspaceId, id);
  if (current.chunkCount && (current.semantic !== input.semantic || current.credentialId !== input.credentialId)) {
    throw new AppError("Delete existing documents before changing the embedding configuration", 409);
  }
  if (input.credentialId) await resolveCredentialSecrets(workspaceId, new Set([input.credentialId]));
  const result = await (await collections()).stores.findOneAndUpdate({ workspaceId, id }, { $set: { ...input, updatedAt: new Date() }, ...(!input.credentialId ? { $unset: { credentialId: "" } } : {}) }, { returnDocument: "after" });
  if (!result) throw new AppError("Document store not found", 404);
  return result;
}

async function deleteSourceFile(fileId: string | undefined) {
  if (!fileId) return;
  const { files } = await collections();
  await files.delete(new ObjectId(fileId)).catch(() => undefined);
}

export async function deleteDocumentStore(workspaceId: string, id: string): Promise<void> {
  await getDocumentStore(workspaceId, id);
  const { db, stores, documents, chunks, history } = await collections();
  const inUse = await db.collection("flows").findOne({ workspaceId, "flowData.nodes.data.config.storeIds": id });
  if (inUse) throw new AppError("Document store is in use by a flow", 409);
  for (const document of await documents.find({ workspaceId, storeId: id }).toArray()) await deleteSourceFile(document.source?.fileId);
  // Vectors live on the chunk records, so deleting chunks also removes them from the vector index.
  await chunks.deleteMany({ workspaceId, storeId: id });
  await documents.deleteMany({ workspaceId, storeId: id });
  await history.deleteMany({ workspaceId, storeId: id });
  await stores.deleteOne({ workspaceId, id });
}

export async function extractFileText(buffer: Buffer, name: string, mimeType: string): Promise<string> {
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "pdf" && ["application/pdf", "application/octet-stream", ""].includes(mimeType) && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    // PDF.js takes ownership of the bytes it is given, so pass a private copy.
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try { pdf = await getDocumentProxy(new Uint8Array(buffer)); }
    catch (error) { throw new AppError(`Could not read this PDF${error instanceof Error && error.message ? `: ${error.message.slice(0, 200)}` : ""}`, 400); }
    try {
      const { text } = await extractPdfText(pdf, { mergePages: false });
      return text.join("\n\n");
    } finally {
      await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => undefined);
    }
  }
  if (extension === "docx" && ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream", ""].includes(mimeType)) {
    return (await mammoth.extractRawText({ buffer })).value;
  }
  if (["txt", "md", "csv", "json", "jsonl", "html", "htm"].includes(extension ?? "")) {
    if (buffer.includes(0)) throw new AppError("The file must contain UTF-8 text", 400);
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  }
  throw new AppError("Supported files: PDF, DOCX, TXT, MD, CSV, JSON, JSONL, and HTML", 400);
}

function isHtmlName(name: string) { return /\.html?$/i.test(name); }

/** Reads the text of a loader source. HTML stays raw for the HTML-to-Markdown splitter and is reduced to text otherwise. */
async function loadSource(loader: LoaderType, source: LoaderSource & { buffer?: Buffer; name: string; mimeType: string }, options: LoaderOptions): Promise<string> {
  let text: string;
  let html = false;
  try {
    if (loader === "file") {
      if (!source.buffer) throw new AppError("The source file is unavailable", 400);
      text = await extractFileText(source.buffer, source.name, source.mimeType);
      html = isHtmlName(source.name);
    } else if (loader === "url") {
      const response = await safeRemoteFetch(source.url ?? "", { headers: { Accept: "text/html,text/plain;q=0.9" } });
      const bytes = await limitedResponseBytes(response, MAX_FILE_BYTES);
      if (!response.ok) throw new AppError(`The page returned HTTP ${response.status}`, 502);
      text = bytes.toString("utf8");
      html = /html/i.test(response.headers.get("content-type") ?? "text/html");
      if (html && options.selector) {
        const $ = loadHtml(text);
        text = $(options.selector).map((_, element) => $.html(element)).get().join("\n");
        if (!text.trim()) throw new AppError("The CSS selector matched nothing on the page", 400);
      }
    } else {
      text = source.text ?? "";
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error("Document loader failed", { loader, name: source.name, error });
    throw new AppError(`Could not read this document${error instanceof Error && error.message ? `: ${error.message.slice(0, 200)}` : ""}`, 400);
  }
  if (html && options.splitter.type !== "htmlToMarkdown") {
    const $ = loadHtml(text);
    $("script, style, noscript, iframe").remove();
    text = $.root().text().replace(/\n{3,}/g, "\n\n");
  }
  if (text.length > MAX_TEXT_CHARS) throw new AppError("Extracted document text exceeds the 2 million character limit", 413);
  return text;
}

async function chunksFor(text: string, name: string, loader: LoaderType, options: LoaderOptions): Promise<ProcessedChunk[]> {
  let pieces: ProcessedChunk[];
  try { pieces = await buildChunks(text, { name, loader }, options); }
  catch (error) { throw new AppError(error instanceof Error ? error.message : "Invalid text splitter settings", 400); }
  if (!pieces.length) throw new AppError("The document contains no extractable text", 400);
  if (pieces.length > MAX_CHUNKS) throw new AppError(`Document exceeds the ${MAX_CHUNKS} chunk limit. Use a larger chunk size.`, 413);
  return pieces;
}

async function describeInput(input: LoaderInput): Promise<{ name: string; mimeType: string; size: number; buffer?: Buffer; source: LoaderSource }> {
  if (input.loader === "file") {
    if (input.file.size === 0 || input.file.size > MAX_FILE_BYTES) throw new AppError("File must be between 1 byte and 5 MB", 413);
    return { name: input.file.name.slice(0, 255), mimeType: input.file.type, size: input.file.size, buffer: Buffer.from(await input.file.arrayBuffer()), source: {} };
  }
  if (input.loader === "url") {
    let url: URL;
    try { url = new URL(input.url); } catch { throw new AppError("Enter a valid page URL", 400); }
    return { name: url.toString().slice(0, 255), mimeType: "text/html", size: 0, source: { url: url.toString() } };
  }
  if (!input.text.trim()) throw new AppError("Enter some text", 400);
  if (input.text.length > MAX_TEXT_CHARS) throw new AppError("Text exceeds the 2 million character limit", 413);
  return { name: input.name.trim().slice(0, 255) || "Pasted text", mimeType: "text/plain", size: Buffer.byteLength(input.text), source: { text: input.text } };
}

/** Splits a source without saving anything, so the builder can tune splitter settings. */
export async function previewChunks(workspaceId: string, storeId: string, input: LoaderInput, rawOptions: unknown, limit = 20) {
  await getDocumentStore(workspaceId, storeId);
  const options = loaderOptionsSchema.parse(rawOptions ?? {});
  const described = await describeInput(input);
  const text = await loadSource(input.loader, { ...described.source, buffer: described.buffer, name: described.name, mimeType: described.mimeType }, options);
  const pieces = await chunksFor(text, described.name, input.loader, options);
  return { total: pieces.length, characters: text.length, chunks: pieces.slice(0, Math.min(100, Math.max(1, limit))).map((piece) => ({ text: piece.text, characters: piece.text.length, metadata: piece.metadata })) };
}

async function recordHistory(entry: Omit<UpsertHistoryEntry, "id" | "at">) {
  const { history } = await collections();
  await history.insertOne({ ...entry, id: randomUUID(), at: new Date() });
}

/** Writes one loader's chunks through the record manager and returns upsert counts. */
async function upsertLoaderChunks(store: DocumentStore, document: StoreDocument, pieces: ProcessedChunk[], cleanup: LoaderOptions["cleanup"]): Promise<UpsertCounts> {
  const { stores, chunks } = await collections();
  const filter = { workspaceId: store.workspaceId, storeId: store.id, documentId: document.id };
  const existing = await chunks.find(filter, { projection: { _id: 0, id: 1, hash: 1, index: 1 } }).toArray();
  const plan = planRecords(existing.map((item) => item.hash ?? item.id), pieces, cleanup);
  const vectors = await embed(store, plan.add.map((piece) => piece.text));

  const staleIds = existing.filter((item) => plan.deleteHashes.includes(item.hash ?? item.id)).map((item) => item.id);
  if (staleIds.length) await chunks.deleteMany({ ...filter, id: { $in: staleIds } });

  const now = new Date();
  const positions = new Map(pieces.map((piece, index) => [piece.hash, index]));
  let nextIndex = 0;
  if (cleanup === "incremental") {
    // Move kept chunks out of the way, then write every chunk at its new position.
    const kept = existing.filter((item) => item.hash && positions.has(item.hash));
    for (const item of kept) await chunks.updateOne({ ...filter, id: item.id }, { $set: { index: -1 - positions.get(item.hash!)! } });
    for (const item of kept) await chunks.updateOne({ ...filter, id: item.id }, { $set: { index: positions.get(item.hash!)!, updatedAt: now } });
  } else {
    nextIndex = existing.reduce((max, item) => Math.max(max, item.index + 1), 0);
  }
  const records = plan.add.map((piece, i): DocumentChunk => ({
    id: randomUUID(), ...filter, name: document.name,
    index: cleanup === "incremental" ? positions.get(piece.hash)! : nextIndex + i,
    text: piece.text, metadata: piece.metadata, hash: piece.hash,
    ...(vectors[i] ? { vector: vectors[i] } : {}), createdAt: now,
  }));
  if (records.length) await chunks.insertMany(records);

  const chunkCount = await chunks.countDocuments(filter);
  const delta = chunkCount - document.chunkCount;
  await stores.updateOne({ workspaceId: store.workspaceId, id: store.id }, { $inc: { chunkCount: delta }, $set: { updatedAt: now, lastUpsertAt: now } });
  document.chunkCount = chunkCount;
  return { added: records.length, updated: 0, skipped: plan.skipped, deleted: staleIds.length };
}

async function saveSourceFile(workspaceId: string, storeId: string, name: string, mimeType: string, buffer: Buffer): Promise<string> {
  const { files } = await collections();
  const upload = files.openUploadStream(name, { metadata: { workspaceId, storeId, mimeType } });
  await new Promise<void>((resolve, reject) => { upload.once("finish", () => resolve()).once("error", reject); upload.end(buffer); });
  return upload.id.toString();
}

async function readSourceFile(fileId: string): Promise<Buffer> {
  const { files } = await collections();
  const parts: Buffer[] = [];
  for await (const part of files.openDownloadStream(new ObjectId(fileId))) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/**
 * Adds a loader to a store, or re-processes an existing one (documentId) with a new source and settings.
 * Chunks are saved and embedded in the same request; the loader row shows SYNCING meanwhile.
 */
/** Job types for the queue (src/lib/server/jobs.ts); their handlers are in src/lib/server/job-handlers.ts. */
export const PROCESS_LOADER_JOB = "documents.process";
export const REFRESH_STORE_JOB = "documents.refresh";

type LoaderArgs = [workspaceId: string, storeId: string, input: LoaderInput | undefined, rawOptions: unknown, documentId?: string, action?: UpsertHistoryEntry["action"]];

/** Loads, splits and upserts one loader, and waits for it. Used by the public upsert API and refresh. */
export async function processLoader(...args: LoaderArgs): Promise<{ document: StoreDocument; counts: UpsertCounts }> {
  const { document, upsert } = await prepareLoader(...args);
  const counts = await upsert();
  return { document: { ...document, status: "SYNC", lastResult: counts }, counts };
}

/**
 * The same, but embedding and saving the chunks happen in a queued job. Reading and splitting happen first, so a
 * bad file or page fails the request itself, and the source is saved, so the job can run again from it if a worker
 * is cut off. The document comes back SYNCING and turns SYNC (with lastResult) or ERROR when the job ends.
 */
export async function processLoaderInBackground(...args: LoaderArgs): Promise<{ document: StoreDocument; jobId: string }> {
  const [workspaceId, storeId, , , , action = "process"] = args;
  const { document } = await prepareLoader(...args);
  const job = await enqueueJob(PROCESS_LOADER_JOB, workspaceId, { storeId, documentId: document.id, action });
  return { document, jobId: job.id };
}

/** Marks a loader as failed, for a job that gave up. */
export async function markLoaderFailed(workspaceId: string, storeId: string, documentId: string, message: string): Promise<void> {
  const { documents } = await collections();
  await documents.updateOne({ workspaceId, storeId, id: documentId }, { $set: { status: "ERROR", error: message.slice(0, 500), updatedAt: new Date() } });
}

/** Marks a loader as being processed again, between attempts of its job. */
export async function markLoaderSyncing(workspaceId: string, storeId: string, documentId: string): Promise<void> {
  const { documents } = await collections();
  await documents.updateOne({ workspaceId, storeId, id: documentId }, { $set: { status: "SYNCING", updatedAt: new Date() }, $unset: { error: "" } });
}

async function prepareLoader(workspaceId: string, storeId: string, input: LoaderInput | undefined, rawOptions: unknown, documentId?: string, action: UpsertHistoryEntry["action"] = "process"): Promise<{ document: StoreDocument; upsert: () => Promise<UpsertCounts> }> {
  const store = await getDocumentStore(workspaceId, storeId);
  const { documents } = await collections();
  const existing = documentId ? await documents.findOne({ workspaceId, storeId, id: documentId }) : null;
  if (documentId && !existing) throw new AppError("Document not found", 404);
  // Settings left out of a re-process request keep the loader's saved values.
  const supplied = typeof rawOptions === "object" && rawOptions !== null && !Array.isArray(rawOptions) ? rawOptions as Record<string, unknown> : {};
  const options = loaderOptionsSchema.parse({ ...(existing?.options ?? {}), ...Object.fromEntries(Object.entries(supplied).filter(([, value]) => value !== undefined)) });
  if (!input && !existing) throw new AppError("Choose a file, page or text to load", 400);

  let name: string; let mimeType: string; let size: number; let buffer: Buffer | undefined; let source: LoaderSource; let loader: LoaderType;
  if (input) {
    const described = await describeInput(input);
    ({ name, mimeType, size, buffer, source } = described);
    loader = input.loader;
  } else {
    // Re-run the stored source with new settings.
    ({ name, mimeType, size } = existing!);
    loader = existing!.loader ?? "file";
    source = existing!.source ?? {};
    if (loader === "file") {
      if (!source.fileId) throw new AppError("This document was uploaded before source files were kept. Upload it again to re-process it.", 409);
      buffer = await readSourceFile(source.fileId);
    }
  }

  const text = await loadSource(loader, { ...source, buffer, name, mimeType }, options);
  const pieces = await chunksFor(text, name, loader, options);

  const now = new Date();
  const document: StoreDocument = existing
    ? { ...existing, name, mimeType, size, loader, options, status: "SYNCING", updatedAt: now }
    : { id: randomUUID(), workspaceId, storeId, name, mimeType, size, chunkCount: 0, loader, options, status: "SYNCING", createdAt: now, updatedAt: now };
  if (loader === "file" && buffer && input) {
    const previousFile = existing?.source?.fileId;
    source = { fileId: await saveSourceFile(workspaceId, storeId, name, mimeType, buffer) };
    if (previousFile) await deleteSourceFile(previousFile);
  }
  document.source = source;
  const { _id, ...stored } = document as StoreDocument & { _id?: unknown };
  void _id;
  await documents.updateOne({ workspaceId, storeId, id: document.id }, { $set: stored }, { upsert: true });

  const upsert = async () => {
    try {
      const counts = await upsertLoaderChunks(store, document, pieces, existing ? options.cleanup : "incremental");
      await documents.updateOne({ workspaceId, storeId, id: document.id }, { $set: { status: "SYNC", chunkCount: document.chunkCount, lastResult: counts, updatedAt: new Date() }, $unset: { error: "" } });
      await recordHistory({ workspaceId, storeId, documentId: document.id, documentName: name, action, counts, splitter: options.splitter });
      return counts;
    } catch (error) {
      const message = error instanceof AppError ? error.message : "Processing failed";
      await documents.updateOne({ workspaceId, storeId, id: document.id }, { $set: { status: "ERROR", error: message, updatedAt: new Date() } });
      throw error;
    }
  };

  return { document, upsert };
}

/**
 * Re-runs every loader in the background. Marks them SYNCING first so the page shows the work at once; a loader
 * that fails is marked ERROR with the reason.
 */
export async function startRefresh(workspaceId: string, storeId: string): Promise<{ started: number; jobId?: string }> {
  await getDocumentStore(workspaceId, storeId);
  const { documents } = await collections();
  const loaders = await documents.find({ workspaceId, storeId }, { projection: { id: 1 } }).toArray();
  if (!loaders.length) return { started: 0 };
  for (const loader of loaders) await documents.updateOne({ workspaceId, storeId, id: loader.id }, { $set: { status: "SYNCING", updatedAt: new Date() }, $unset: { error: "" } });
  const job = await enqueueJob(REFRESH_STORE_JOB, workspaceId, { storeId }, { maxAttempts: 1 });
  return { started: loaders.length, jobId: job.id };
}

/** Compatibility wrapper for the original upload form. */
export async function addStoreDocument(workspaceId: string, storeId: string, file: File, chunkSize = 1200, chunkOverlap = 180): Promise<StoreDocument> {
  return (await processLoader(workspaceId, storeId, { loader: "file", file }, { splitter: { type: "recursive", chunkSize, chunkOverlap } })).document;
}

/** Re-runs every loader from its stored source and settings. */
export async function refreshDocumentStore(workspaceId: string, storeId: string, overrides: Record<string, unknown> = {}): Promise<{ counts: UpsertCounts; failures: { documentId: string; name: string; message: string }[] }> {
  const { documents } = await collections();
  const loaders = await documents.find({ workspaceId, storeId }).toArray();
  const counts: UpsertCounts = { added: 0, updated: 0, skipped: 0, deleted: 0 };
  const failures: { documentId: string; name: string; message: string }[] = [];
  for (const document of loaders) {
    try {
      const options = { ...(document.options ?? {}), ...(typeof overrides[document.id] === "object" && overrides[document.id] !== null ? overrides[document.id] as object : {}), cleanup: "incremental" };
      const result = await processLoader(workspaceId, storeId, undefined, options, document.id, "refresh");
      for (const key of Object.keys(counts) as (keyof UpsertCounts)[]) counts[key] += result.counts[key];
    } catch (error) {
      const message = error instanceof AppError ? error.message : "Refresh failed";
      failures.push({ documentId: document.id, name: document.name, message });
      // Reading the source can fail before the loader is marked; mark it here so the page shows why.
      await documents.updateOne({ workspaceId, storeId, id: document.id }, { $set: { status: "ERROR", error: message, updatedAt: new Date() } });
    }
  }
  return { counts, failures };
}

export async function listStoreDocuments(workspaceId: string, storeId: string): Promise<StoreDocument[]> {
  await getDocumentStore(workspaceId, storeId);
  return (await collections()).documents.find({ workspaceId, storeId }, { projection: { _id: 0, "source.text": 0 } }).sort({ createdAt: -1 }).toArray();
}

export async function deleteStoreDocument(workspaceId: string, storeId: string, documentId: string): Promise<void> {
  const { stores, documents, chunks } = await collections();
  const document = await documents.findOne({ workspaceId, storeId, id: documentId });
  if (!document) throw new AppError("Document not found", 404);
  const removed = await chunks.deleteMany({ workspaceId, storeId, documentId });
  await documents.deleteOne({ workspaceId, storeId, id: documentId });
  await deleteSourceFile(document.source?.fileId);
  await stores.updateOne({ workspaceId, id: storeId }, { $inc: { chunkCount: -removed.deletedCount }, $set: { updatedAt: new Date() } });
}

export async function listDocumentChunks(workspaceId: string, storeId: string, documentId: string, page = 1, pageSize = 25) {
  const { documents, chunks } = await collections();
  if (!await documents.findOne({ workspaceId, storeId, id: documentId })) throw new AppError("Document not found", 404);
  const filter = { workspaceId, storeId, documentId };
  const size = Math.min(100, Math.max(1, pageSize));
  const [total, items] = await Promise.all([
    chunks.countDocuments(filter),
    chunks.find(filter, { projection: { _id: 0, vector: 0 } }).sort({ index: 1 }).skip((Math.max(1, page) - 1) * size).limit(size).toArray(),
  ]);
  return { total, page: Math.max(1, page), pageSize: size, chunks: items };
}

export const chunkInputSchema = z.object({
  text: z.string().trim().min(1).max(20_000),
  metadata: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,59}$/), z.union([z.string().max(2000), z.number(), z.boolean()])).default({}),
});

async function markEdited(store: DocumentStore, documentId: string, delta: number) {
  const { stores, documents } = await collections();
  const now = new Date();
  await stores.updateOne({ workspaceId: store.workspaceId, id: store.id }, { $inc: { chunkCount: delta }, $set: { updatedAt: now, lastUpsertAt: now } });
  await documents.updateOne({ workspaceId: store.workspaceId, storeId: store.id, id: documentId }, { $inc: { chunkCount: delta }, $set: { updatedAt: now } });
}

/** Edits a chunk's text and metadata and re-embeds it. */
export async function updateChunk(workspaceId: string, storeId: string, chunkId: string, input: z.infer<typeof chunkInputSchema>): Promise<DocumentChunk> {
  const store = await getDocumentStore(workspaceId, storeId);
  const { chunks } = await collections();
  const current = await chunks.findOne({ workspaceId, storeId, id: chunkId });
  if (!current) throw new AppError("Chunk not found", 404);
  const [vector] = await embed(store, [input.text]);
  const updated = await chunks.findOneAndUpdate(
    { workspaceId, storeId, id: chunkId },
    { $set: { text: input.text, metadata: input.metadata, hash: chunkHash(input.text, input.metadata), updatedAt: new Date(), ...(vector ? { vector } : {}) } },
    { returnDocument: "after", projection: { _id: 0, vector: 0 } },
  );
  await markEdited(store, current.documentId, 0);
  await recordHistory({ workspaceId, storeId, documentId: current.documentId, documentName: current.name, action: "process", counts: { added: 0, updated: 1, skipped: 0, deleted: 0 } });
  return updated!;
}

/** Adds a chunk by hand at the end of a document. */
export async function addChunk(workspaceId: string, storeId: string, documentId: string, input: z.infer<typeof chunkInputSchema>): Promise<DocumentChunk> {
  const store = await getDocumentStore(workspaceId, storeId);
  const { documents, chunks } = await collections();
  const document = await documents.findOne({ workspaceId, storeId, id: documentId });
  if (!document) throw new AppError("Document not found", 404);
  const last = await chunks.find({ workspaceId, storeId, documentId }).sort({ index: -1 }).limit(1).next();
  const [vector] = await embed(store, [input.text]);
  const record: DocumentChunk = { id: randomUUID(), workspaceId, storeId, documentId, name: document.name, index: (last?.index ?? -1) + 1, text: input.text, metadata: input.metadata, hash: chunkHash(input.text, input.metadata), ...(vector ? { vector } : {}), createdAt: new Date() };
  await chunks.insertOne(record);
  await markEdited(store, documentId, 1);
  await recordHistory({ workspaceId, storeId, documentId, documentName: document.name, action: "process", counts: { added: 1, updated: 0, skipped: 0, deleted: 0 } });
  const { vector: _vector, ...visible } = record;
  void _vector;
  return visible;
}

export async function deleteChunk(workspaceId: string, storeId: string, chunkId: string): Promise<void> {
  const store = await getDocumentStore(workspaceId, storeId);
  const { chunks } = await collections();
  const current = await chunks.findOneAndDelete({ workspaceId, storeId, id: chunkId });
  if (!current) throw new AppError("Chunk not found", 404);
  await markEdited(store, current.documentId, -1);
  await recordHistory({ workspaceId, storeId, documentId: current.documentId, documentName: current.name, action: "process", counts: { added: 0, updated: 0, skipped: 0, deleted: 1 } });
}

export async function listUpsertHistory(workspaceId: string, storeId: string, from?: Date, to?: Date): Promise<UpsertHistoryEntry[]> {
  await getDocumentStore(workspaceId, storeId);
  const { history } = await collections();
  const at: Record<string, Date> = {};
  if (from) at.$gte = from;
  if (to) at.$lte = to;
  return history.find({ workspaceId, storeId, ...(Object.keys(at).length ? { at } : {}) }, { projection: { _id: 0 } }).sort({ at: -1 }).limit(200).toArray();
}

export async function deleteUpsertHistory(workspaceId: string, storeId: string, ids: string[]): Promise<number> {
  const { history } = await collections();
  return (await history.deleteMany({ workspaceId, storeId, id: { $in: ids.slice(0, 200) } })).deletedCount;
}

function matchesFilter(metadata: Record<string, unknown> | undefined, filter: Record<string, unknown> | undefined) {
  if (!filter || !Object.keys(filter).length) return true;
  return Object.entries(filter).every(([key, value]) => String(metadata?.[key] ?? "") === String(value));
}

export async function retrieveStoreChunks(workspaceId: string, storeIds: string[], query: string, topK = 5, metadataFilter?: Record<string, unknown>): Promise<RetrievedChunk[]> {
  if (!storeIds.length) return [];
  const { stores, chunks } = await collections();
  const uniqueIds = [...new Set(storeIds)].slice(0, 8);
  const limit = Math.min(10, Math.max(1, topK));
  const selectedStores = await stores.find({ workspaceId, id: { $in: uniqueIds } }).toArray();
  if (selectedStores.length !== uniqueIds.length) throw new AppError("A selected document store is unavailable", 400);
  const filter = metadataFilter && Object.keys(metadataFilter).length ? metadataFilter : undefined;
  const semanticStore = selectedStores.find((store) => store.semantic);
  if (semanticStore) {
    try {
      const queryVector = await (await embeddingModel(semanticStore)).embedQuery(query);
      const results = await chunks.aggregate<RetrievedChunk>([
        { $vectorSearch: { index: "document_chunks_vector", path: "vector", queryVector, numCandidates: Math.max(100, limit * 20), limit: filter ? limit * 10 : limit, filter: { workspaceId, storeId: { $in: uniqueIds } } } },
        { $project: { _id: 0, id: 1, storeId: 1, documentId: 1, name: 1, index: 1, text: 1, metadata: 1, score: { $meta: "vectorSearchScore" } } },
      ]).toArray();
      const filtered = results.filter((chunk) => matchesFilter(chunk.metadata, filter)).slice(0, limit);
      if (filtered.length) return filtered;
    } catch {
      // Atlas Vector Search may be unavailable during local development or while its index builds.
    }
  }
  const records = await chunks.find({ workspaceId, storeId: { $in: uniqueIds } }, { projection: { _id: 0, vector: 0 } }).limit(4000).toArray();
  return records.filter((chunk) => matchesFilter(chunk.metadata, filter)).map((chunk) => ({ ...chunk, score: scoreDocumentChunk(query, chunk.text) }))
    .filter((chunk) => chunk.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}
