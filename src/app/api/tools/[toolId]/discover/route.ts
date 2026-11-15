import { discoverMcpActions, getWorkspaceTool } from "@/lib/server/workspace-tools";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";
import { resolveWorkspaceVariables } from "@/lib/server/workspace-resources";

export const runtime = "nodejs";
type Context = { params: Promise<{ toolId: string }> };
export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession(); if (!session) return errorJson(401, "Authentication required");
    // Connects to the MCP server with the workspace's secrets.
    requirePermission(session, "resources:write");
    const tool = await getWorkspaceTool(session.workspaceId, (await params).toolId);
    const names = new Set<string>();
    for (const token of Object.values(tool.headers)) { const match = /^\{\{\s*\$vars\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}$/.exec(token); if (match) names.add(match[1]); }
    const vars = await resolveWorkspaceVariables(session.workspaceId, names);
    return Response.json({ actions: await discoverMcpActions(tool, vars) });
  } catch (error) { return errorResponse(error); }
}
