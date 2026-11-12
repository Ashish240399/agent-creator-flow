import { addStoreDocument, listStoreDocuments } from "@/lib/server/document-stores";
import { AppError, errorJson, errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };
const MAX_UPLOAD_BYTES = 5.5 * 1024 * 1024;

async function readUploadForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    throw new AppError("Upload must use multipart form data", 400);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (!Number.isFinite(declared) || declared < 0 || declared > MAX_UPLOAD_BYTES) {
    throw new AppError("Upload is too large", 413);
  }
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

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ documents: await listStoreDocuments(session.workspaceId, (await params).storeId) });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const form = await readUploadForm(request);
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("Select a file to upload", 400);
    const chunkSize = Number(form.get("chunkSize") ?? 1200);
    const chunkOverlap = Number(form.get("chunkOverlap") ?? 180);
    return Response.json({ document: await addStoreDocument(session.workspaceId, (await params).storeId, file, chunkSize, chunkOverlap) }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
