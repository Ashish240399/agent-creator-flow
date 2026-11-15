import { NextResponse } from "next/server";
import { endOtherSessions } from "@/lib/server/accounts";
import { recordAudit } from "@/lib/server/audit";
import { errorResponse } from "@/lib/server/errors";
import { createSessionToken, requireSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";

export const runtime = "nodejs";

/** Signs the account out on every other device and browser. */
export async function DELETE() {
  try {
    const session = await requireSession("workspace:read");
    await endOtherSessions(session.userId);
    await recordAudit(session, "account.signout_all", session.email);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE, await createSessionToken(session), sessionCookieOptions);
    return response;
  } catch (error) { return errorResponse(error); }
}
