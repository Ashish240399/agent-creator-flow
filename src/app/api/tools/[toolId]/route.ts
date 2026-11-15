import { deleteWorkspaceTool, getWorkspaceTool, toolInputSchema, updateWorkspaceTool } from "@/lib/server/workspace-tools";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ toolId: string }> };
export async function GET(_request: Request, { params }: Context) {
  try { const session = await getSession(); if (!session) return errorJson(401, "Authentication required"); return Response.json({ tool: await getWorkspaceTool(session.workspaceId, (await params).toolId) }); }
  catch (error) { return errorResponse(error); }
}
export async function PUT(request: Request, { params }: Context) {
  try { const session = await getSession(); if (!session) return errorJson(401, "Authentication required"); requirePermission(session, "resources:write"); const input = toolInputSchema.parse(await request.json()); return Response.json({ tool: await updateWorkspaceTool(session.workspaceId, (await params).toolId, input) }); }
  catch (error) { return errorResponse(error); }
}
export async function DELETE(_request: Request, { params }: Context) {
  try { const session = await getSession(); if (!session) return errorJson(401, "Authentication required"); requirePermission(session, "resources:write"); await deleteWorkspaceTool(session.workspaceId, (await params).toolId); return Response.json({ success: true }); }
  catch (error) { return errorResponse(error); }
}
