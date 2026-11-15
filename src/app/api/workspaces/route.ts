import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/errors";
import { createSessionToken, requireSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";
import { createWorkspace } from "@/lib/server/team";
import { listUserWorkspaces } from "@/lib/server/workspaces";

export const runtime = "nodejs";

/** The signed-in user's workspaces with their role in each. */
export async function GET() {
  try {
    const session = await requireSession();
    return Response.json({ workspaces: await listUserWorkspaces(session.userId), current: session.workspaceId });
  } catch (error) { return errorResponse(error); }
}

/** Creates a workspace owned by the signed-in user and switches to it. */
export async function POST(request: Request) {
  try {
    // Any signed-in member: creating your own workspace, or switching to one you belong to (checked below).
    const session = await requireSession("workspace:read");
    const body = await request.json().catch(() => ({}));
    const workspace = await createWorkspace(session, body?.name);
    const response = NextResponse.json({ workspace }, { status: 201 });
    response.cookies.set(SESSION_COOKIE, await createSessionToken({ userId: session.userId, email: session.email, workspaceId: workspace.id }), sessionCookieOptions);
    return response;
  } catch (error) { return errorResponse(error); }
}
