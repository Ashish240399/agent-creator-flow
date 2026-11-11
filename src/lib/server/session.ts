import "server-only";

import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { AppError, requireEnvironment } from "@/lib/server/errors";

export const SESSION_COOKIE = "agent_builder_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;
const SESSION_ISSUER = "agent-creator-flow";

export type Session = {
  userId: string;
  workspaceId: string;
  email: string;
};

function sessionKey(): Uint8Array {
  const secret = requireEnvironment("APP_SESSION_SECRET");
  if (secret.length < 32) {
    throw new AppError("APP_SESSION_SECRET must contain at least 32 characters", 503);
  }
  return new TextEncoder().encode(secret);
}

export async function createSessionToken(session: Session): Promise<string> {
  return new SignJWT({ workspaceId: session.workspaceId, email: session.email })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(SESSION_ISSUER)
    .setSubject(session.userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(sessionKey());
}

export async function getSession(): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const key = sessionKey();
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: SESSION_ISSUER,
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.workspaceId !== "string" ||
      typeof payload.email !== "string"
    ) {
      return null;
    }
    return {
      userId: payload.sub,
      workspaceId: payload.workspaceId,
      email: payload.email,
    };
  } catch {
    return null;
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_TTL_SECONDS,
};
