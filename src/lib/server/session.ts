import "server-only";

import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { can, type Permission, type Role } from "@/lib/agentflow/permissions";
import { AppError, requireEnvironment } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { resolveMembership } from "@/lib/server/workspaces";

export const SESSION_COOKIE = "agent_builder_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;
const SESSION_ISSUER = "agent-creator-flow";

/** What the cookie says: who is signed in and which workspace they last chose. */
export type SessionClaims = {
  userId: string;
  workspaceId: string;
  email: string;
  /** Read from the token; set by createSessionToken from the account. */
  sessionVersion?: number;
};

/** A checked session: the claims plus the role the user has in that workspace right now. */
export type Session = SessionClaims & { role: Role };

function sessionKey(): Uint8Array {
  const secret = requireEnvironment("APP_SESSION_SECRET");
  if (secret.length < 32) {
    throw new AppError("APP_SESSION_SECRET must contain at least 32 characters", 503);
  }
  return new TextEncoder().encode(secret);
}

/** The account's current session version; changing the password or signing out everywhere raises it. */
async function sessionVersionOf(userId: string): Promise<number | null> {
  const user = await (await getDatabase()).collection<{ id: string; sessionVersion?: number }>("users").findOne({ id: userId }, { projection: { _id: 0, sessionVersion: 1 } });
  return user ? user.sessionVersion ?? 0 : null;
}

export async function createSessionToken(session: SessionClaims): Promise<string> {
  const sv = (await sessionVersionOf(session.userId)) ?? 0;
  return new SignJWT({ workspaceId: session.workspaceId, email: session.email, sv })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(SESSION_ISSUER)
    .setSubject(session.userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(sessionKey());
}

/**
 * The signed-in user and their role in the active workspace, checked against the database on every request, so
 * a removed member or a changed role takes effect at once. If they were removed from the workspace the cookie
 * names, their own workspace is used instead.
 */
export async function getSession(): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const claims = await readSessionToken(token);
  if (!claims) return null;
  // A cookie from before a password change or "sign out everywhere" no longer works.
  const version = await sessionVersionOf(claims.userId);
  if (version === null || version !== claims.sessionVersion) return null;
  const membership = await resolveMembership(claims.userId, claims.workspaceId);
  return membership ? { ...claims, workspaceId: membership.workspaceId, role: membership.role } : null;
}

/** Throws 403 unless the session's role allows `permission`. Use after checking the session exists. */
export function requirePermission(session: Session, permission: Permission): void {
  if (!can(session.role, permission)) throw new AppError(`Your role (${session.role}) can't do this in this workspace`, 403);
}

/** The session, or a 401/403 AppError. For routes that only need one permission. */
export async function requireSession(permission: Permission = "workspace:read"): Promise<Session> {
  const session = await getSession();
  if (!session) throw new AppError("Authentication required", 401);
  requirePermission(session, permission);
  return session;
}

export async function readSessionToken(token: string): Promise<SessionClaims | null> {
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
      // Cookies issued before session versions existed count as version 0, so nobody is signed out by the change.
      sessionVersion: typeof payload.sv === "number" ? payload.sv : 0,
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
