import "server-only";

/**
 * Each workspace brings its own model keys. The server's OPENAI_API_KEY, ANTHROPIC_API_KEY and GOOGLE_API_KEY are
 * a fallback only in local development (`npm run dev`) with ALLOW_SERVER_MODEL_KEYS=true.
 *
 * Production builds (`next start`, every Vercel deployment) never use the server's keys, whatever the setting says,
 * so no user can spend the owner's credits.
 */
export function serverModelKeysAllowed(): boolean {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) return false;
  return process.env.ALLOW_SERVER_MODEL_KEYS?.trim().toLowerCase() === "true";
}
