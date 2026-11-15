import { createDocumentStore, getDocumentStore, processLoader, type LoaderInput } from "@/lib/server/document-stores";
import { AppError, errorJson, errorResponse } from "@/lib/server/errors";
import { readUploadForm } from "@/lib/server/loader-requests";
import { getSession, requirePermission } from "@/lib/server/session";
import { getDatabase } from "@/lib/server/mongo";
import type { UpsertCounts } from "@/lib/agentflow/document-config";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };

const SPLITTER_ALIASES: Record<string, string> = {
  recursiveCharacterTextSplitter: "recursive", characterTextSplitter: "character", tokenTextSplitter: "token",
  markdownTextSplitter: "markdown", codeTextSplitter: "code", htmlToMarkdownTextSplitter: "htmlToMarkdown",
};

function json(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { throw new AppError(`${label} must be valid JSON`, 400); }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * Programmatic upsert. Cases:
 * 1. docId plus files: add the files as new loaders that reuse that loader's settings.
 * 2. docId, replaceExisting: true, plus a file, url or text: replace that loader's content.
 * 3. loader and splitter objects: a new loader from scratch.
 * 4. createNewDocStore: true with docStore.name: create a store, then load into it.
 * Embedding and vector store come from the store itself; embedding, vectorStore and recordManager objects are ignored.
 */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const workspaceId = session.workspaceId;
    let storeId = (await params).storeId;

    const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
    const fields: Record<string, unknown> = {};
    const files: File[] = [];
    if (contentType.startsWith("multipart/form-data")) {
      for (const [key, value] of (await readUploadForm(request)).entries()) {
        if (value instanceof File) files.push(value);
        else fields[key] = value;
      }
    } else {
      Object.assign(fields, record(await request.json().catch(() => { throw new AppError("Request body must be valid JSON", 400); })));
    }

    if (fields.createNewDocStore === true || fields.createNewDocStore === "true") {
      const docStore = record(json(fields.docStore, "docStore"));
      const name = typeof docStore.name === "string" ? docStore.name : "";
      if (!name.trim()) throw new AppError("docStore.name is required to create a new store", 400);
      const base = fields.docId ? await getDocumentStore(workspaceId, storeId) : undefined;
      storeId = (await createDocumentStore(workspaceId, { name, description: typeof docStore.description === "string" ? docStore.description : "", semantic: base?.semantic ?? true, ...(base?.credentialId ? { credentialId: base.credentialId } : {}) })).id;
    }

    const docId = typeof fields.docId === "string" && fields.docId ? fields.docId : undefined;
    const replaceExisting = fields.replaceExisting === true || fields.replaceExisting === "true";
    const loader = record(json(fields.loader, "loader"));
    const loaderConfig = record(loader.config);
    const splitter = record(json(fields.splitter, "splitter"));
    const splitterConfig = record(splitter.config);
    const metadata = record(json(fields.metadata, "metadata"));

    // Settings of an existing loader, when docId is given.
    let baseOptions: Record<string, unknown> = {};
    if (docId) {
      const original = await (await getDatabase()).collection("store_documents").findOne({ workspaceId, storeId: (await params).storeId, id: docId });
      if (!original) throw new AppError("docId does not match a loader in this store", 404);
      baseOptions = record(original.options);
    }
    const options: Record<string, unknown> = { ...baseOptions };
    if (Object.keys(splitter).length) {
      const name = String(splitter.name ?? "recursive");
      options.splitter = { ...record(baseOptions.splitter), type: SPLITTER_ALIASES[name] ?? name, ...splitterConfig };
    }
    if (Object.keys(metadata).length) options.metadata = { ...record(baseOptions.metadata), ...metadata };
    if (typeof loaderConfig.selector === "string") options.selector = loaderConfig.selector;

    const inputs: LoaderInput[] = files.map((file) => ({ loader: "file", file }));
    const url = typeof loaderConfig.url === "string" ? loaderConfig.url : typeof fields.url === "string" ? fields.url : undefined;
    const text = typeof loaderConfig.text === "string" ? loaderConfig.text : typeof fields.text === "string" ? fields.text : undefined;
    if (url) inputs.push({ loader: "url", url });
    if (text) inputs.push({ loader: "text", name: typeof loaderConfig.name === "string" ? loaderConfig.name : "API text", text });
    if (!inputs.length && !(docId && replaceExisting)) throw new AppError("Send files, a loader URL, or loader text to upsert", 400);
    if (replaceExisting && inputs.length > 1) throw new AppError("replaceExisting accepts one file, URL or text", 400);

    const totals: UpsertCounts = { added: 0, updated: 0, skipped: 0, deleted: 0 };
    const documents = [];
    for (const input of inputs.length ? inputs : [undefined]) {
      const replaceId = replaceExisting && docId && storeId === (await params).storeId ? docId : undefined;
      const result = await processLoader(workspaceId, storeId, input, options, replaceId, "api");
      documents.push({ id: result.document.id, name: result.document.name, chunkCount: result.document.chunkCount });
      for (const key of Object.keys(totals) as (keyof UpsertCounts)[]) totals[key] += result.counts[key];
    }
    return Response.json({ storeId, numAdded: totals.added, numUpdated: totals.updated, numSkipped: totals.skipped, numDeleted: totals.deleted, documents });
  } catch (error) { return errorResponse(error); }
}
