import "server-only";

import { randomUUID } from "node:crypto";
import { load as loadHtml } from "cheerio";
import { OpenAIEmbeddings } from "@langchain/openai";
import mammoth from "mammoth";
import { z } from "zod";
import { scoreDocumentChunk, splitDocumentText } from "@/lib/agentflow/document-text";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { resolveCredentialSecrets } from "@/lib/server/workspace-resources";

export const storeInputSchema = z.object({ name: z.string().trim().min(1).max(100), description: z.string().trim().max(2000).default(""), semantic: z.boolean().default(true), credentialId: z.string().uuid().optional() });
export type DocumentStore = { id: string; workspaceId: string; name: string; description: string; semantic: boolean; credentialId?: string; chunkCount: number; createdAt: Date; updatedAt: Date };
export type StoreDocument = { id: string; workspaceId: string; storeId: string; name: string; mimeType: string; size: number; chunkCount: number; createdAt: Date };
export type DocumentChunk = { id: string; workspaceId: string; storeId: string; documentId: string; name: string; index: number; text: string; vector?: number[]; createdAt: Date };
export type RetrievedChunk = Pick<DocumentChunk, "storeId" | "documentId" | "name" | "index" | "text"> & { score: number };

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_CHUNKS = 500;
let indexPromise: Promise<void> | undefined;
let vectorIndexPromise: Promise<void> | undefined;

async function collections() {
  const db = await getDatabase();
  const stores = db.collection<DocumentStore>("document_stores");
  const documents = db.collection<StoreDocument>("store_documents");
  const chunks = db.collection<DocumentChunk>("document_chunks");
  indexPromise ??= Promise.all([
    stores.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    documents.createIndex({ workspaceId: 1, storeId: 1 }),
    chunks.createIndex({ workspaceId: 1, storeId: 1, documentId: 1, index: 1 }, { unique: true }),
  ]).then(() => undefined).catch((error) => { indexPromise = undefined; throw error; });
  await indexPromise;
  return { stores, documents, chunks };
}

async function embeddingModel(store: DocumentStore): Promise<OpenAIEmbeddings> {
  const credential = store.credentialId ? (await resolveCredentialSecrets(store.workspaceId, new Set([store.credentialId])))[store.credentialId] : undefined;
  const apiKey = credential?.apiKey || process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new AppError("Configure an OpenAI credential or OPENAI_API_KEY for semantic search", 503);
  return new OpenAIEmbeddings({ apiKey, model: "text-embedding-3-small", dimensions: 1536, batchSize: 50 });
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

export async function listDocumentStores(workspaceId: string): Promise<DocumentStore[]> {
  return (await collections()).stores.find({ workspaceId }).sort({ updatedAt: -1 }).toArray();
}

export async function getDocumentStore(workspaceId: string, id: string): Promise<DocumentStore> {
  const store = await (await collections()).stores.findOne({ workspaceId, id });
  if (!store) throw new AppError("Document store not found", 404);
  return store;
}

export async function createDocumentStore(workspaceId: string, input: z.infer<typeof storeInputSchema>): Promise<DocumentStore> {
  const now = new Date();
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

export async function deleteDocumentStore(workspaceId: string, id: string): Promise<void> {
  const db = await getDatabase();
  await getDocumentStore(workspaceId, id);
  const inUse = await db.collection("flows").findOne({ workspaceId, "flowData.nodes.data.config.storeIds": id });
  if (inUse) throw new AppError("Document store is in use by a flow", 409);
  const { stores, documents, chunks } = await collections();
  await chunks.deleteMany({ workspaceId, storeId: id });
  await documents.deleteMany({ workspaceId, storeId: id });
  await stores.deleteOne({ workspaceId, id });
}

async function extractText(buffer: Buffer, name: string, mimeType: string): Promise<string> {
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "pdf" && ["application/pdf", "application/octet-stream", ""].includes(mimeType) && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    // Import the library implementation directly: its package entrypoint loads sample files in debug mode.
    const parsePdf = require("pdf-parse/lib/pdf-parse.js") as (data: Buffer) => Promise<{ text: string }>;
    return (await parsePdf(buffer)).text;
  }
  if (extension === "docx" && mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return (await mammoth.extractRawText({ buffer })).value;
  }
  if (["txt", "md", "csv", "json", "html", "htm"].includes(extension ?? "")) {
    if (buffer.includes(0)) throw new AppError("The file must contain UTF-8 text", 400);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return extension === "html" || extension === "htm" ? loadHtml(text).text() : text;
  }
  throw new AppError("Supported files: PDF, DOCX, TXT, MD, CSV, JSON, and HTML", 400);
}

export async function addStoreDocument(workspaceId: string, storeId: string, file: File, chunkSize = 1200, chunkOverlap = 180): Promise<StoreDocument> {
  const store = await getDocumentStore(workspaceId, storeId);
  if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new AppError("File must be between 1 byte and 5 MB", 413);
  const buffer = Buffer.from(await file.arrayBuffer());
  let text: string;
  try { text = await extractText(buffer, file.name, file.type); }
  catch (error) { if (error instanceof AppError) throw error; throw new AppError("Could not read this document", 400); }
  if (text.length > 2_000_000) throw new AppError("Extracted document text exceeds the 2 million character limit", 413);
  let pieces: string[];
  try { pieces = splitDocumentText(text, chunkSize, chunkOverlap); }
  catch (error) { throw new AppError(error instanceof Error ? error.message : "Invalid text splitter settings", 400); }
  if (!pieces.length) throw new AppError("The document contains no extractable text", 400);
  if (pieces.length > MAX_CHUNKS) throw new AppError("Document exceeds the 500 chunk limit", 413);
  let vectors: number[][] = [];
  if (store.semantic) {
    try { vectors = await (await embeddingModel(store)).embedDocuments(pieces); }
    catch (error) { if (error instanceof AppError) throw error; throw new AppError("Could not embed the document. Check the OpenAI credential and account limits.", 502); }
    if (vectors.length !== pieces.length || vectors.some((vector) => vector.length !== 1536)) throw new AppError("Embedding provider returned an unexpected vector shape", 502);
    // Atlas builds this index asynchronously; lexical retrieval remains available until it is ready.
    await ensureVectorIndex().catch(() => undefined);
  }
  const now = new Date();
  const document: StoreDocument = { id: randomUUID(), workspaceId, storeId, name: file.name.slice(0, 255), mimeType: file.type, size: file.size, chunkCount: pieces.length, createdAt: now };
  const records = pieces.map((piece, index): DocumentChunk => ({ id: randomUUID(), workspaceId, storeId, documentId: document.id, name: document.name, index, text: piece, ...(vectors[index] ? { vector: vectors[index] } : {}), createdAt: now }));
  const { stores, documents, chunks } = await collections();
  await documents.insertOne(document);
  try { await chunks.insertMany(records); }
  catch (error) { await chunks.deleteMany({ workspaceId, documentId: document.id }); await documents.deleteOne({ workspaceId, id: document.id }); throw error; }
  await stores.updateOne({ workspaceId, id: storeId }, { $inc: { chunkCount: pieces.length }, $set: { updatedAt: now } });
  return document;
}

export async function listStoreDocuments(workspaceId: string, storeId: string): Promise<StoreDocument[]> {
  await getDocumentStore(workspaceId, storeId);
  return (await collections()).documents.find({ workspaceId, storeId }).sort({ createdAt: -1 }).toArray();
}

export async function deleteStoreDocument(workspaceId: string, storeId: string, documentId: string): Promise<void> {
  const { stores, documents, chunks } = await collections();
  const document = await documents.findOne({ workspaceId, storeId, id: documentId });
  if (!document) throw new AppError("Document not found", 404);
  await chunks.deleteMany({ workspaceId, storeId, documentId });
  await documents.deleteOne({ workspaceId, storeId, id: documentId });
  await stores.updateOne({ workspaceId, id: storeId }, { $inc: { chunkCount: -document.chunkCount }, $set: { updatedAt: new Date() } });
}

export async function retrieveStoreChunks(workspaceId: string, storeIds: string[], query: string, topK = 5): Promise<RetrievedChunk[]> {
  if (!storeIds.length) return [];
  const { stores, chunks } = await collections();
  const uniqueIds = [...new Set(storeIds)].slice(0, 8);
  const selectedStores = await stores.find({ workspaceId, id: { $in: uniqueIds } }).toArray();
  if (selectedStores.length !== uniqueIds.length) throw new AppError("A selected document store is unavailable", 400);
  const semanticStore = selectedStores.find((store) => store.semantic);
  if (semanticStore) {
    try {
      const queryVector = await (await embeddingModel(semanticStore)).embedQuery(query);
      const results = await chunks.aggregate<DocumentChunk & { score: number }>([
        { $vectorSearch: { index: "document_chunks_vector", path: "vector", queryVector, numCandidates: Math.max(100, topK * 20), limit: Math.min(10, Math.max(1, topK)), filter: { workspaceId, storeId: { $in: uniqueIds } } } },
        { $project: { _id: 0, storeId: 1, documentId: 1, name: 1, index: 1, text: 1, score: { $meta: "vectorSearchScore" } } },
      ]).toArray();
      if (results.length) return results;
    } catch {
      // Atlas Vector Search may be unavailable during local development or while its index builds.
    }
  }
  const records = await chunks.find({ workspaceId, storeId: { $in: uniqueIds } }, { projection: { _id: 0 } }).limit(4000).toArray();
  return records.map((chunk) => ({ ...chunk, score: scoreDocumentChunk(query, chunk.text) }))
    .filter((chunk) => chunk.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.min(10, Math.max(1, topK)));
}
