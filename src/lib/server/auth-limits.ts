import "server-only";

// Brute-force protection for sign-in and sign-up (Phase 4 hardening). Limits are kept in MongoDB, so they hold
// across server instances. The email limit locks out guessing on one account; the IP limit slows sweeps.

import { clientIp } from "@/lib/agentflow/flow-config";
import { AppError } from "@/lib/server/errors";
import { hitRateLimit } from "@/lib/server/rate-limit";

export const AUTH_LIMITS = {
  signInPerEmail: { limit: 10, windowSeconds: 15 * 60 },
  signInPerIp: { limit: 30, windowSeconds: 10 * 60 },
  signUpPerIp: { limit: 10, windowSeconds: 60 * 60 },
  ssoPerIp: { limit: 30, windowSeconds: 10 * 60 },
};

function ipOf(request: Request): string {
  return clientIp(request.headers, Number(process.env.TRUSTED_PROXY_COUNT ?? 0) || 0);
}

async function enforce(key: string, rule: { limit: number; windowSeconds: number }) {
  const { allowed, retryAfterSeconds } = await hitRateLimit(key, rule.limit, rule.windowSeconds);
  if (!allowed) {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    throw new AppError(`Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, 429);
  }
}

export async function limitSignIn(request: Request, email: string): Promise<void> {
  await enforce(`signin-ip:${ipOf(request)}`, AUTH_LIMITS.signInPerIp);
  await enforce(`signin-email:${email.trim().toLowerCase()}`, AUTH_LIMITS.signInPerEmail);
}

export async function limitSignUp(request: Request): Promise<void> {
  await enforce(`signup-ip:${ipOf(request)}`, AUTH_LIMITS.signUpPerIp);
}

export async function limitSsoStart(request: Request): Promise<void> {
  await enforce(`sso-ip:${ipOf(request)}`, AUTH_LIMITS.ssoPerIp);
}
