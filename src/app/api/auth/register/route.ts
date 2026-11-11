import { NextResponse } from "next/server";
import { registrationSchema, registerAccount } from "@/lib/server/accounts";
import { errorResponse } from "@/lib/server/errors";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const input = registrationSchema.parse(await request.json());
    const session = await registerAccount(input);
    const token = await createSessionToken(session);
    const response = NextResponse.json({ user: { email: session.email } }, { status: 201 });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
