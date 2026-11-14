import { errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";
import { deleteTemplate } from "@/lib/server/templates";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ templateId: string }> };

/** Deletes one of the caller's own templates. Flows already made from it are not affected. */
export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    const { templateId } = await params;
    await deleteTemplate(session.workspaceId, templateId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
