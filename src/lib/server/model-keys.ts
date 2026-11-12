import "server-only";

/**
 * Each workspace brings its own model keys. The server's OPENAI_API_KEY, ANTHROPIC_API_KEY and GOOGLE_API_KEY are
 * only used when ALLOW_SERVER_MODEL_KEYS=true, for local testing or a single-user install.
 */
export function serverModelKeysAllowed(): boolean {
  return process.env.ALLOW_SERVER_MODEL_KEYS?.trim().toLowerCase() === "true";
}
