import { NextResponse } from "next/server";
import { limitSsoStart } from "@/lib/server/auth-limits";
import { errorResponse } from "@/lib/server/errors";
import { SSO_STATE_COOKIE, startSsoSignIn } from "@/lib/server/sso";

export const runtime = "nodejs";

/** Starts single sign-on for an email: returns where to send the browser, and remembers the sign-in in a cookie. */
export async function POST(request: Request) {
  try {
    await limitSsoStart(request);
    const body = await request.json().catch(() => ({}));
    const { redirectUrl, stateCookie } = await startSsoSignIn(body?.email, new URL(request.url).origin);
    const response = NextResponse.json({ redirectUrl });
    // lax: the identity provider sends the browser back with a top-level GET.
    response.cookies.set(SSO_STATE_COOKIE, stateCookie, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/sso", maxAge: 600 });
    return response;
  } catch (error) { return errorResponse(error); }
}
