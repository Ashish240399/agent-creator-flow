import "server-only";

import { getDatabase } from "@/lib/server/mongo";

type Counter = { key: string; count: number; expiresAt: Date };

let indexes: Promise<void> | undefined;

/**
 * Fixed-window rate limit kept in MongoDB, so it holds across serverless instances. Counters expire through a
 * TTL index shortly after their window ends.
 */
export async function hitRateLimit(scope: string, limit: number, windowSeconds: number, now = Date.now()): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const counters = (await getDatabase()).collection<Counter>("rate_limits");
  indexes ??= Promise.all([
    counters.createIndex({ key: 1 }, { unique: true }),
    counters.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]).then(() => undefined).catch((error) => { indexes = undefined; throw error; });
  await indexes;
  const windowMs = windowSeconds * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const key = `${scope}:${windowStart}`;
  const result = await counters.findOneAndUpdate(
    { key },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + windowMs + 60_000) } },
    { upsert: true, returnDocument: "after" },
  );
  const count = result?.count ?? 1;
  return { allowed: count <= limit, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)) };
}
