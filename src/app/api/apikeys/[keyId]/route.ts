import { apiKeyInputSchema, deleteApiKey, listApiKeys, renameApiKey } from "@/lib/server/api-keys";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { recordAudit } from "@/lib/server/audit";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ keyId: string }> };

export async function PUT(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "apikeys:manage");
    const input = apiKeyInputSchema.parse(await request.json());
    const key = await renameApiKey(session.workspaceId, (await params).keyId, input);
    await recordAudit(session, "apikey.update", input.name);
    return Response.json({ key });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "apikeys:manage");
    const keyId = (await params).keyId;
    const name = (await listApiKeys(session.workspaceId)).find((item) => item.id === keyId)?.name ?? keyId;
    await deleteApiKey(session.workspaceId, keyId);
    await recordAudit(session, "apikey.delete", name);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
