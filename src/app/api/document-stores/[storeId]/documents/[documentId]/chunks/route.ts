import { addChunk, chunkInputSchema, listDocumentChunks } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string; documentId: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { storeId, documentId } = await params;
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 1) || 1;
    const pageSize = Number(url.searchParams.get("pageSize") ?? 25) || 25;
    return Response.json(await listDocumentChunks(session.workspaceId, storeId, documentId, page, pageSize));
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { storeId, documentId } = await params;
    const input = chunkInputSchema.parse(await request.json());
    return Response.json({ chunk: await addChunk(session.workspaceId, storeId, documentId, input) }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
