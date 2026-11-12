import { deleteStoreDocument } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string; documentId: string }> };

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { storeId, documentId } = await params;
    await deleteStoreDocument(session.workspaceId, storeId, documentId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
