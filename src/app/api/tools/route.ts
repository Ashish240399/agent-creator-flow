import { createWorkspaceTool, listWorkspaceTools, toolInputSchema } from "@/lib/server/workspace-tools";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export async function GET() {
  try { const session = await getSession(); if (!session) return errorJson(401, "Authentication required"); return Response.json({ tools: await listWorkspaceTools(session.workspaceId) }); }
  catch (error) { return errorResponse(error); }
}
export async function POST(request: Request) {
  try { const session = await getSession(); if (!session) return errorJson(401, "Authentication required"); requirePermission(session, "resources:write"); const input = toolInputSchema.parse(await request.json()); return Response.json({ tool: await createWorkspaceTool(session.workspaceId, input) }, { status: 201 }); }
  catch (error) { return errorResponse(error); }
}
