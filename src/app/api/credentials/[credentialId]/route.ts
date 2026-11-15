import { credentialUpdateSchema, deleteCredential, listCredentials, updateCredential } from "@/lib/server/workspace-resources";
import { errorResponse } from "@/lib/server/errors";
import { recordAudit } from "@/lib/server/audit";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ credentialId: string }> };

export async function PUT(request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "credentials:manage");
    const { credentialId } = await params;
    const input = credentialUpdateSchema.parse(await request.json());
    const credential = await updateCredential(session.workspaceId, credentialId, input);
    await recordAudit(session, "credential.update", credential.name);
    return Response.json({ credential });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "credentials:manage");
    const { credentialId } = await params;
    const name = (await listCredentials(session.workspaceId)).find((item) => item.id === credentialId)?.name ?? credentialId;
    await deleteCredential(session.workspaceId, credentialId);
    await recordAudit(session, "credential.delete", name);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
