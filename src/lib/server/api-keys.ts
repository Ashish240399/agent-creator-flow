import "server-only";

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

/**
 * Workspace API keys. Only a SHA-256 hash is stored, so the full key is shown once at creation and can
 * never be revealed again; the list shows a short prefix to tell keys apart.
 */
type ApiKeyRecord = {
  id: string;
  workspaceId: string;
  name: string;
  keyHash: string;
  /** First characters of the key, safe to display. */
  prefix: string;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt?: Date;
};

export type ApiKeyView = Omit<ApiKeyRecord, "keyHash" | "workspaceId"> & { flowCount: number; flows: { id: string; name: string }[] };

export const apiKeyInputSchema = z.object({ name: z.string().trim().min(1).max(100) });

export const API_KEY_PREFIX = "ac_";

let indexes: Promise<void> | undefined;

async function collection() {
  const keys = (await getDatabase()).collection<ApiKeyRecord>("api_keys");
  indexes ??= Promise.all([
    keys.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    keys.createIndex({ keyHash: 1 }, { unique: true }),
  ]).then(() => undefined).catch((error) => { indexes = undefined; throw error; });
  await indexes;
  return keys;
}

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** A new random key: "ac_" followed by 43 URL-safe characters (256 bits). */
export function generateApiKey(): string {
  return `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
}

/** Reads a bearer token from the Authorization header. */
export function bearerToken(request: Request): string | undefined {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

async function flowsUsingKeys(workspaceId: string, keyIds: string[]) {
  const flows = await (await getDatabase()).collection<{ id: string; name: string; config?: { apiKeyId?: string } }>("flows")
    .find({ workspaceId, "config.apiKeyId": { $in: keyIds } }, { projection: { _id: 0, id: 1, name: 1, "config.apiKeyId": 1 } })
    .toArray();
  const byKey = new Map<string, { id: string; name: string }[]>();
  for (const flow of flows) {
    const keyId = flow.config?.apiKeyId;
    if (keyId) byKey.set(keyId, [...(byKey.get(keyId) ?? []), { id: flow.id, name: flow.name }]);
  }
  return byKey;
}

function view(record: ApiKeyRecord, flows: { id: string; name: string }[] = []): ApiKeyView {
  return { id: record.id, name: record.name, prefix: record.prefix, createdAt: record.createdAt, updatedAt: record.updatedAt, lastUsedAt: record.lastUsedAt, flowCount: flows.length, flows };
}

export async function listApiKeys(workspaceId: string): Promise<ApiKeyView[]> {
  const records = await (await collection()).find({ workspaceId }).sort({ createdAt: -1 }).toArray();
  const usage = await flowsUsingKeys(workspaceId, records.map((record) => record.id));
  return records.map((record) => view(record, usage.get(record.id)));
}

/** Creates a key and returns the full secret. This is the only time it is available. */
export async function createApiKey(workspaceId: string, input: z.infer<typeof apiKeyInputSchema>): Promise<{ key: ApiKeyView; secret: string }> {
  const secret = generateApiKey();
  const now = new Date();
  const record: ApiKeyRecord = { id: randomUUID(), workspaceId, name: input.name, keyHash: hashApiKey(secret), prefix: secret.slice(0, API_KEY_PREFIX.length + 6), createdAt: now, updatedAt: now };
  await (await collection()).insertOne(record);
  return { key: view(record), secret };
}

export async function renameApiKey(workspaceId: string, id: string, input: z.infer<typeof apiKeyInputSchema>): Promise<ApiKeyView> {
  const result = await (await collection()).findOneAndUpdate({ workspaceId, id }, { $set: { name: input.name, updatedAt: new Date() } }, { returnDocument: "after" });
  if (!result) throw new AppError("API key not found", 404);
  return view(result, (await flowsUsingKeys(workspaceId, [id])).get(id));
}

export async function deleteApiKey(workspaceId: string, id: string): Promise<void> {
  const keys = await collection();
  if (!await keys.findOne({ workspaceId, id })) throw new AppError("API key not found", 404);
  const flows = (await flowsUsingKeys(workspaceId, [id])).get(id) ?? [];
  if (flows.length) throw new AppError(`API key is assigned to: ${flows.map((flow) => flow.name).join(", ")}. Remove it from those flows first.`, 409);
  await keys.deleteOne({ workspaceId, id });
}

export async function apiKeyExists(workspaceId: string, id: string): Promise<boolean> {
  return Boolean(await (await collection()).findOne({ workspaceId, id }, { projection: { _id: 1 } }));
}

/**
 * Checks a presented secret against the key assigned to a flow. The hash lookup is exact, and the final
 * comparison runs in constant time.
 */
export async function verifyFlowApiKey(workspaceId: string, keyId: string, secret: string | undefined): Promise<boolean> {
  if (!secret || !secret.startsWith(API_KEY_PREFIX) || secret.length > 200) return false;
  const keys = await collection();
  const record = await keys.findOne({ workspaceId, id: keyId });
  if (!record) return false;
  const presented = Buffer.from(hashApiKey(secret), "hex");
  const stored = Buffer.from(record.keyHash, "hex");
  if (presented.length !== stored.length || !timingSafeEqual(presented, stored)) return false;
  // Best effort; a failed timestamp update must not fail the request.
  await keys.updateOne({ workspaceId, id: keyId }, { $set: { lastUsedAt: new Date() } }).catch(() => undefined);
  return true;
}
