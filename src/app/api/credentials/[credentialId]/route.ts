import { credentialUpdateSchema, deleteCredential, updateCredential } from "@/lib/server/workspace-resources";
import { errorResponse } from "@/lib/server/errors";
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
    return Response.json({ credential: await updateCredential(session.workspaceId, credentialId, input) });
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
    await deleteCredential(session.workspaceId, credentialId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
