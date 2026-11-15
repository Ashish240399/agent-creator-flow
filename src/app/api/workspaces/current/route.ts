import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/errors";
import { createSessionToken, requireSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";
import { deleteWorkspace, renameWorkspace } from "@/lib/server/team";

export const runtime = "nodejs";

/** Renames the active workspace (admins and the owner). */
export async function PATCH(request: Request) {
  try {
    const session = await requireSession("workspace:manage");
    const body = await request.json().catch(() => ({}));
    return Response.json({ workspace: await renameWorkspace(session, body?.name) });
  } catch (error) { return errorResponse(error); }
}

/** Deletes the active workspace and everything in it (owner only; send its name as `confirm`). */
export async function DELETE(request: Request) {
  try {
    const session = await requireSession("workspace:delete");
    const body = await request.json().catch(() => ({}));
    const next = await deleteWorkspace(session, body?.confirm);
    const response = NextResponse.json({ deleted: true, workspaceId: next });
    response.cookies.set(SESSION_COOKIE, await createSessionToken({ userId: session.userId, email: session.email, workspaceId: next }), sessionCookieOptions);
    return response;
  } catch (error) { return errorResponse(error); }
}
