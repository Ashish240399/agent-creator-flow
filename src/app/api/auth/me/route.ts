import { permissionsOf } from "@/lib/agentflow/permissions";
import { serverModelKeysAllowed } from "@/lib/server/model-keys";
import { getSession } from "@/lib/server/session";
import { errorResponse } from "@/lib/server/errors";
import { getWorkspace, listUserWorkspaces } from "@/lib/server/workspaces";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ user: null }, { status: 401 });
    const [workspace, workspaces] = await Promise.all([getWorkspace(session.workspaceId), listUserWorkspaces(session.userId)]);
    return Response.json({
      user: { id: session.userId, email: session.email },
      // The active workspace and what this user may do in it; the UI hides what the role can't do.
      workspace: { id: session.workspaceId, name: workspace?.name ?? "Workspace", role: session.role, ownerId: workspace?.ownerId },
      permissions: permissionsOf(session.role),
      workspaces,
      // serverModelKeys tells the UI whether a "Server default" model key may be offered.
      serverModelKeys: serverModelKeysAllowed(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
