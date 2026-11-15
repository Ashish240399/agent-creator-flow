import { NextResponse } from "next/server";
import { AppError, errorResponse } from "@/lib/server/errors";
import { createSessionToken, getSession, readSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";
import { acceptInvite, describeInvite } from "@/lib/server/team";
import { cookies } from "next/headers";

export const runtime = "nodejs";
type Context = { params: Promise<{ token: string }> };

/** The workspace name, invited email and role, for the invite page. */
export async function GET(_request: Request, { params }: Context) {
  try {
    return Response.json(await describeInvite((await params).token));
  } catch (error) { return errorResponse(error); }
}

/** Accepts the invite with the signed-in account and switches to the workspace. */
export async function POST(_request: Request, { params }: Context) {
  try {
    // Read the cookie's identity directly: a new member has no role in the invited workspace yet.
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const claims = token ? await readSessionToken(token) : null;
    if (!claims || !(await getSession())) throw new AppError("Sign in or create an account with the invited email first", 401);
    const workspaceId = await acceptInvite(claims, (await params).token);
    const response = NextResponse.json({ workspaceId });
    response.cookies.set(SESSION_COOKIE, await createSessionToken({ userId: claims.userId, email: claims.email, workspaceId }), sessionCookieOptions);
    return response;
  } catch (error) { return errorResponse(error); }
}
