import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { AppError } from "@/lib/server/errors";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";
import { finishSsoSignIn, SSO_STATE_COOKIE } from "@/lib/server/sso";

export const runtime = "nodejs";

/** Where the identity provider sends the browser back. Signs in and opens the app, or shows why it failed. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    const claims = await finishSsoSignIn({
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      error: url.searchParams.get("error"),
      stateCookie: (await cookies()).get(SSO_STATE_COOKIE)?.value,
      origin: url.origin,
    });
    const response = NextResponse.redirect(new URL("/", url.origin), 303);
    response.cookies.set(SESSION_COOKIE, await createSessionToken(claims), sessionCookieOptions);
    response.cookies.delete({ name: SSO_STATE_COOKIE, path: "/api/auth/sso" });
    return response;
  } catch (error) {
    const message = error instanceof AppError ? error.message : "Single sign-on failed";
    const target = new URL("/", url.origin);
    target.searchParams.set("ssoError", message);
    return NextResponse.redirect(target, 303);
  }
}
