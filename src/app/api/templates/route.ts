import { errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";
import { createTemplate, listTemplates } from "@/lib/server/templates";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    return Response.json(await listTemplates(session.workspaceId));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Saves one of the caller's flows as a template: { flowId, name, description?, usecases? }. */
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    return Response.json({ template: await createTemplate(session.workspaceId, await request.json()) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
