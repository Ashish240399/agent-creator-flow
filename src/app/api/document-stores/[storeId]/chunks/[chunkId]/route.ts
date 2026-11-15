import { chunkInputSchema, deleteChunk, updateChunk } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string; chunkId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { storeId, chunkId } = await params;
    const input = chunkInputSchema.parse(await request.json());
    return Response.json({ chunk: await updateChunk(session.workspaceId, storeId, chunkId, input) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { storeId, chunkId } = await params;
    await deleteChunk(session.workspaceId, storeId, chunkId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
