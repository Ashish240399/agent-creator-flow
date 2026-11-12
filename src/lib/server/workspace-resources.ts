import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError, requireEnvironment } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

const credentialProviders = ["openai"] as const;

type CredentialProvider = (typeof credentialProviders)[number];

type CredentialRecord = {
  id: string;
  workspaceId: string;
  name: string;
  provider: CredentialProvider;
  encryptedApiKey: string;
  createdAt: Date;
  updatedAt: Date;
};

type VariableRecord = {
  id: string;
  workspaceId: string;
  name: string;
  type: "static" | "runtime";
  encryptedValue?: string;
  createdAt: Date;
  updatedAt: Date;
};

export const credentialCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  provider: z.enum(credentialProviders),
  apiKey: z.string().trim().min(1).max(8192),
});

export const credentialUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  provider: z.enum(credentialProviders),
  apiKey: z.string().trim().max(8192).optional(),
});

const variableNameSchema = z.string().trim().min(1).max(60).regex(/^[A-Za-z][A-Za-z0-9_]*$/);

export const variableCreateSchema = z.discriminatedUnion("type", [
  z.object({ name: variableNameSchema, type: z.literal("static"), value: z.string().min(1).max(8000) }),
  z.object({ name: variableNameSchema, type: z.literal("runtime") }),
]);

export const variableUpdateSchema = z.discriminatedUnion("type", [
  z.object({ name: variableNameSchema, type: z.literal("static"), value: z.string().min(1).max(8000).optional() }),
  z.object({ name: variableNameSchema, type: z.literal("runtime") }),
]);

export type WorkspaceCredential = {
  id: string;
  name: string;
  provider: CredentialProvider;
  secretConfigured: true;
  createdAt: Date;
  updatedAt: Date;
};

export type WorkspaceVariable = {
  id: string;
  name: string;
  type: "static" | "runtime";
  valueConfigured: boolean;
  createdAt: Date;
  updatedAt: Date;
};

let resourceIndexes: Promise<void> | undefined;

function encryptionKey(): Buffer {
  const secret = requireEnvironment("CREDENTIALS_ENCRYPTION_KEY");
  if (secret.length < 32) {
    throw new AppError("CREDENTIALS_ENCRYPTION_KEY must contain at least 32 characters", 503);
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

function encrypt(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

function decrypt(value: string): string {
  const [ivText, tagText, ciphertextText, extra] = value.split(".");
  if (!ivText || !tagText || ciphertextText === undefined || extra !== undefined) {
    throw new AppError("Stored secret has an invalid format", 500);
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new AppError("Stored secret could not be decrypted. Check CREDENTIALS_ENCRYPTION_KEY.", 503);
  }
}

async function collections() {
  const db = await getDatabase();
  const credentials = db.collection<CredentialRecord>("credentials");
  const variables = db.collection<VariableRecord>("workspace_variables");
  resourceIndexes ??= Promise.all([
    credentials.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    credentials.createIndex({ workspaceId: 1, updatedAt: -1 }),
    variables.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    variables.createIndex({ workspaceId: 1, name: 1 }, { unique: true }),
  ]).then(() => undefined);
  await resourceIndexes;
  return { credentials, variables };
}

function publicCredential(record: CredentialRecord): WorkspaceCredential {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    secretConfigured: true,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function publicVariable(record: VariableRecord): WorkspaceVariable {
  return {
    id: record.id,
    name: record.name,
    type: record.type,
    valueConfigured: record.type === "runtime" || Boolean(record.encryptedValue),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export async function listCredentials(workspaceId: string): Promise<WorkspaceCredential[]> {
  const { credentials } = await collections();
  const records = await credentials.find({ workspaceId }).sort({ updatedAt: -1 }).toArray();
  return records.map(publicCredential);
}

export async function createCredential(
  workspaceId: string,
  input: z.infer<typeof credentialCreateSchema>,
): Promise<WorkspaceCredential> {
  const now = new Date();
  const record: CredentialRecord = {
    id: randomUUID(),
    workspaceId,
    name: input.name,
    provider: input.provider,
    encryptedApiKey: encrypt(input.apiKey),
    createdAt: now,
    updatedAt: now,
  };
  const { credentials } = await collections();
  await credentials.insertOne(record);
  return publicCredential(record);
}

export async function updateCredential(
  workspaceId: string,
  id: string,
  input: z.infer<typeof credentialUpdateSchema>,
): Promise<WorkspaceCredential> {
  const { credentials } = await collections();
  const current = await credentials.findOne({ workspaceId, id });
  if (!current) throw new AppError("Credential not found", 404);
  const result = await credentials.findOneAndUpdate(
    { workspaceId, id },
    {
      $set: {
        name: input.name,
        provider: input.provider,
        ...(input.apiKey ? { encryptedApiKey: encrypt(input.apiKey) } : {}),
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError("Credential not found", 404);
  return publicCredential(result);
}

export async function deleteCredential(workspaceId: string, id: string): Promise<void> {
  const db = await getDatabase();
  const { credentials } = await collections();
  const current = await credentials.findOne({ workspaceId, id }, { projection: { _id: 0, name: 1 } });
  if (!current) throw new AppError("Credential not found", 404);
  const usages = await db.collection<{ name: string }>("flows").find(
    { workspaceId, "flowData.nodes.data.config.credentialId": id },
    { projection: { _id: 0, name: 1 } },
  ).limit(10).toArray();
  if (usages.length) {
    const names = usages.map((flow) => flow.name).join(", ");
    throw new AppError(`Credential is in use by: ${names}`, 409);
  }
  const storeUsingCredential = await db.collection("document_stores").findOne({ workspaceId, credentialId: id });
  if (storeUsingCredential) throw new AppError("Credential is in use by a document store", 409);
  await credentials.deleteOne({ workspaceId, id });
}

export async function listVariables(workspaceId: string): Promise<WorkspaceVariable[]> {
  const { variables } = await collections();
  const records = await variables.find({ workspaceId }).sort({ name: 1 }).toArray();
  return records.map(publicVariable);
}

export async function createVariable(
  workspaceId: string,
  input: z.infer<typeof variableCreateSchema>,
): Promise<WorkspaceVariable> {
  const now = new Date();
  const record: VariableRecord = {
    id: randomUUID(),
    workspaceId,
    name: input.name,
    type: input.type,
    ...(input.type === "static" ? { encryptedValue: encrypt(input.value) } : {}),
    createdAt: now,
    updatedAt: now,
  };
  const { variables } = await collections();
  try {
    await variables.insertOne(record);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError(`Variable "${input.name}" already exists`, 409);
    }
    throw error;
  }
  return publicVariable(record);
}

export async function updateVariable(
  workspaceId: string,
  id: string,
  input: z.infer<typeof variableUpdateSchema>,
): Promise<WorkspaceVariable> {
  const { variables } = await collections();
  const current = await variables.findOne({ workspaceId, id });
  if (!current) throw new AppError("Variable not found", 404);
  if (input.type === "static" && current.type === "runtime" && input.value === undefined) {
    throw new AppError("Enter a value before changing a runtime variable to static", 400);
  }
  const encryptedValue = input.type === "static"
    ? input.value !== undefined
      ? encrypt(input.value)
      : current.type === "static"
        ? current.encryptedValue
        : undefined
    : undefined;
  let result: VariableRecord | null;
  try {
    result = await variables.findOneAndUpdate(
      { workspaceId, id },
      {
        $set: {
          name: input.name,
          type: input.type,
          ...(encryptedValue ? { encryptedValue } : {}),
          updatedAt: new Date(),
        },
        ...(input.type === "runtime" ? { $unset: { encryptedValue: "" } } : {}),
      },
      { returnDocument: "after" },
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError(`Variable "${input.name}" already exists`, 409);
    }
    throw error;
  }
  if (!result) throw new AppError("Variable not found", 404);
  return publicVariable(result);
}

export async function deleteVariable(workspaceId: string, id: string): Promise<void> {
  const { variables } = await collections();
  const result = await variables.deleteOne({ workspaceId, id });
  if (result.deletedCount === 0) throw new AppError("Variable not found", 404);
}

export async function resolveWorkspaceVariables(
  workspaceId: string,
  names: Set<string>,
): Promise<Record<string, string>> {
  if (!names.size) return {};
  const { variables } = await collections();
  const records = await variables.find({ workspaceId, name: { $in: [...names] } }).toArray();
  const result: Record<string, string> = {};
  for (const record of records) {
    if (record.type === "static") {
      result[record.name] = record.encryptedValue ? decrypt(record.encryptedValue) : "";
      continue;
    }
    const value = process.env[record.name];
    if (value === undefined) throw new AppError(`Runtime variable ${record.name} is not configured on the server`, 503);
    result[record.name] = value;
  }
  return result;
}

export async function resolveCredentialSecrets(
  workspaceId: string,
  credentialIds: Set<string>,
): Promise<Record<string, { provider: CredentialProvider; apiKey: string }>> {
  if (!credentialIds.size) return {};
  const { credentials } = await collections();
  const records = await credentials.find({ workspaceId, id: { $in: [...credentialIds] } }).toArray();
  const resolved: Record<string, { provider: CredentialProvider; apiKey: string }> = {};
  for (const id of credentialIds) {
    const record = records.find((candidate) => candidate.id === id);
    if (!record) throw new AppError("A selected credential no longer exists in this workspace", 400);
    resolved[id] = { provider: record.provider, apiKey: decrypt(record.encryptedApiKey) };
  }
  return resolved;
}
