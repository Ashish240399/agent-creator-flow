import { createCredential, credentialCreateSchema, listCredentials } from "@/lib/server/workspace-resources";
import { errorResponse } from "@/lib/server/errors";
import { recordAudit } from "@/lib/server/audit";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    return Response.json({ credentials: await listCredentials(session.workspaceId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "credentials:manage");
    const input = credentialCreateSchema.parse(await request.json());
    const credential = await createCredential(session.workspaceId, input);
    await recordAudit(session, "credential.create", credential.name, { provider: credential.provider });
    return Response.json({ credential }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
