import { apiKeyInputSchema, deleteApiKey, renameApiKey } from "@/lib/server/api-keys";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ keyId: string }> };

export async function PUT(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "apikeys:manage");
    const input = apiKeyInputSchema.parse(await request.json());
    return Response.json({ key: await renameApiKey(session.workspaceId, (await params).keyId, input) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "apikeys:manage");
    await deleteApiKey(session.workspaceId, (await params).keyId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
