import { NextResponse } from "next/server";
import { changePassword } from "@/lib/server/accounts";
import { recordAudit } from "@/lib/server/audit";
import { AppError, errorResponse } from "@/lib/server/errors";
import { hitRateLimit } from "@/lib/server/rate-limit";
import { createSessionToken, requireSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";

export const runtime = "nodejs";

/** Changes the signed-in user's password. Other devices are signed out; this one gets a fresh cookie. */
export async function POST(request: Request) {
  try {
    const session = await requireSession("workspace:read");
    if (!(await hitRateLimit(`password:${session.userId}`, 10, 3600)).allowed) throw new AppError("Too many attempts. Try again in an hour.", 429);
    const body = await request.json().catch(() => ({}));
    await changePassword(session.userId, body?.currentPassword, body?.newPassword);
    await recordAudit(session, "account.password", session.email);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE, await createSessionToken(session), sessionCookieOptions);
    return response;
  } catch (error) { return errorResponse(error); }
}
