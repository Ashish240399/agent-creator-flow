import { deleteDocumentStore, describeDocumentStore, updateDocumentStore, storeInputSchema } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ store: await describeDocumentStore(session.workspaceId, (await params).storeId) });
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const input = storeInputSchema.parse(await request.json());
    return Response.json({ store: await updateDocumentStore(session.workspaceId, (await params).storeId, input) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    await deleteDocumentStore(session.workspaceId, (await params).storeId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
