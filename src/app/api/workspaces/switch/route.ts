import { NextResponse } from "next/server";
import { AppError, errorResponse } from "@/lib/server/errors";
import { createSessionToken, requireSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";
import { getMembership } from "@/lib/server/workspaces";

export const runtime = "nodejs";

/** Makes another of the user's workspaces the active one. */
export async function POST(request: Request) {
  try {
    // Any signed-in member: creating your own workspace, or switching to one you belong to (checked below).
    const session = await requireSession("workspace:read");
    const body = await request.json().catch(() => ({}));
    const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId : "";
    const membership = workspaceId ? await getMembership(session.userId, workspaceId) : null;
    if (!membership) throw new AppError("You're not a member of that workspace", 403);
    const response = NextResponse.json({ workspaceId, role: membership.role });
    response.cookies.set(SESSION_COOKIE, await createSessionToken({ userId: session.userId, email: session.email, workspaceId }), sessionCookieOptions);
    return response;
  } catch (error) { return errorResponse(error); }
}
