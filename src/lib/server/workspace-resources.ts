import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { CREDENTIAL_PROVIDERS, CREDENTIAL_TYPES, type CredentialProvider } from "@/lib/agentflow/credential-types";
import { AppError, requireEnvironment } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

type CredentialRecord = {
  id: string;
  workspaceId: string;
  name: string;
  provider: CredentialProvider;
  /** Phase 2 records stored one OpenAI key; read as { apiKey }. */
  encryptedApiKey?: string;
  /** Every field, secret or not, encrypted as one JSON object. */
  encryptedData?: string;
  /** Non-secret fields, kept in clear so the edit form can show them. */
  publicFields?: Record<string, string>;
  createdAt: Date;
  updatedAt: Date;
};

export type ResolvedCredential = { provider: CredentialProvider; apiKey: string; fields: Record<string, string> };

type VariableRecord = {
  id: string;
  workspaceId: string;
  name: string;
  type: "static" | "runtime";
  encryptedValue?: string;
  createdAt: Date;
  updatedAt: Date;
};

const providerSchema = z.enum(CREDENTIAL_PROVIDERS as [CredentialProvider, ...CredentialProvider[]]);
const fieldValuesSchema = z.record(z.string().max(60), z.string().trim().max(8192)).default({});

// `apiKey` at the top level is accepted for clients written against the single-key form.
export const credentialCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  provider: providerSchema,
  apiKey: z.string().trim().max(8192).optional(),
  fields: fieldValuesSchema,
});

export const credentialUpdateSchema = credentialCreateSchema;

/** Checks field names against the provider definition and, when creating, that every required field is present. */
function normalizeFields(
  provider: CredentialProvider,
  input: { apiKey?: string; fields: Record<string, string> },
  existing?: Record<string, string>,
): Record<string, string> {
  const definition = CREDENTIAL_TYPES[provider];
  const supplied: Record<string, string> = { ...input.fields };
  if (input.apiKey && !supplied.apiKey) supplied.apiKey = input.apiKey;
  const allowed = new Set<string>(definition.fields.map((field) => field.name));
  for (const name of Object.keys(supplied)) {
    if (!allowed.has(name)) throw new AppError(`${definition.label} credentials have no field named ${name}`, 400);
  }
  const result: Record<string, string> = {};
  for (const field of definition.fields) {
    const value = supplied[field.name]?.trim();
    // A blank secret on edit keeps the stored value.
    const next = value || (field.secret && existing ? existing[field.name] ?? "" : value ?? "");
    if (!next && !("optional" in field && field.optional)) throw new AppError(`Enter ${field.label.toLowerCase()} for this ${definition.label} credential`, 400);
    if (next) result[field.name] = next;
  }
  for (const name of ["baseUrl", "endpoint"]) {
    if (!result[name]) continue;
    let url: URL | undefined;
    try { url = new URL(result[name]); } catch { /* reported below */ }
    if (!url || url.protocol !== "https:" || url.username || url.password) throw new AppError(`Enter an https:// address for the ${definition.label} ${name === "baseUrl" ? "host" : "endpoint"}`, 400);
    result[name] = url.origin + url.pathname.replace(/\/+$/, "");
  }
  if (provider === "httpApiKey" && result.headerName && !/^[A-Za-z0-9-]{1,60}$/.test(result.headerName)) {
    throw new AppError("Header name may contain letters, digits and hyphens only", 400);
  }
  return result;
}

function publicFieldsOf(provider: CredentialProvider, fields: Record<string, string>): Record<string, string> {
  return Object.fromEntries(CREDENTIAL_TYPES[provider].fields.filter((field) => !field.secret && fields[field.name]).map((field) => [field.name, fields[field.name]]));
}

function credentialFields(record: CredentialRecord): Record<string, string> {
  if (record.encryptedData) {
    const parsed: unknown = JSON.parse(decrypt(record.encryptedData));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new AppError("Stored credential has an invalid format", 500);
    return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)]));
  }
  if (record.encryptedApiKey) return { apiKey: decrypt(record.encryptedApiKey) };
  return {};
}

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
  /** Non-secret fields such as an Azure instance name or a header name. */
  publicFields: Record<string, string>;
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

/** Server settings that a runtime variable may never read, even if an admin lists them. */
const PROTECTED_ENV_NAMES = new Set([
  "MONGODB_URI", "MONGODB_DB", "APP_SESSION_SECRET", "CREDENTIALS_ENCRYPTION_KEY",
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY", "OUTBOUND_ALLOWED_HOSTS", "RUNTIME_VARIABLES_ALLOWED",
]);
const PROTECTED_ENV_PREFIXES = ["NODE_", "NEXT_", "VERCEL", "AWS_", "npm_", "__NEXT"];

/**
 * Runtime variables read the server environment, so every workspace could otherwise read the server's own secrets.
 * Only names the admin lists in RUNTIME_VARIABLES_ALLOWED (comma-separated, exact) are readable.
 */
export function runtimeVariableAllowed(name: string): boolean {
  if (PROTECTED_ENV_NAMES.has(name) || PROTECTED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))) return false;
  const allowed = (process.env.RUNTIME_VARIABLES_ALLOWED ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return allowed.includes(name);
}

function assertRuntimeVariableAllowed(name: string) {
  if (!runtimeVariableAllowed(name)) {
    throw new AppError(`Runtime variable ${name} is not allowed. Ask the server admin to add it to RUNTIME_VARIABLES_ALLOWED, or use a static variable.`, 403);
  }
}

function encryptionKey(): Buffer {
  const secret = requireEnvironment("CREDENTIALS_ENCRYPTION_KEY");
  if (secret.length < 32) {
    throw new AppError("CREDENTIALS_ENCRYPTION_KEY must contain at least 32 characters", 503);
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encrypt(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function decrypt(value: string): string {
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
    publicFields: record.publicFields ?? {},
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
  const fields = normalizeFields(input.provider, input);
  const record: CredentialRecord = {
    id: randomUUID(),
    workspaceId,
    name: input.name,
    provider: input.provider,
    encryptedData: encrypt(JSON.stringify(fields)),
    publicFields: publicFieldsOf(input.provider, fields),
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
  // Secrets are kept only when the provider stays the same.
  const existing = current.provider === input.provider ? credentialFields(current) : undefined;
  const fields = normalizeFields(input.provider, input, existing);
  const result = await credentials.findOneAndUpdate(
    { workspaceId, id },
    {
      $set: {
        name: input.name,
        provider: input.provider,
        encryptedData: encrypt(JSON.stringify(fields)),
        publicFields: publicFieldsOf(input.provider, fields),
        updatedAt: new Date(),
      },
      $unset: { encryptedApiKey: "" },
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
  if (input.type === "runtime") assertRuntimeVariableAllowed(input.name);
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
  if (input.type === "runtime") assertRuntimeVariableAllowed(input.name);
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
    // Checked again here so variables saved before the allowlist existed cannot read protected values.
    assertRuntimeVariableAllowed(record.name);
    const value = process.env[record.name];
    if (value === undefined) throw new AppError(`Runtime variable ${record.name} is not configured on the server`, 503);
    result[record.name] = value;
  }
  return result;
}

/** The provider of a credential in this workspace, or null when there is no such credential. */
export async function credentialProviderOf(workspaceId: string, id: string): Promise<CredentialProvider | null> {
  const { credentials } = await collections();
  const record = await credentials.findOne({ workspaceId, id }, { projection: { provider: 1 } });
  return record?.provider ?? null;
}

export async function resolveCredentialSecrets(
  workspaceId: string,
  credentialIds: Set<string>,
): Promise<Record<string, ResolvedCredential>> {
  if (!credentialIds.size) return {};
  const { credentials } = await collections();
  const records = await credentials.find({ workspaceId, id: { $in: [...credentialIds] } }).toArray();
  const resolved: Record<string, ResolvedCredential> = {};
  for (const id of credentialIds) {
    const record = records.find((candidate) => candidate.id === id);
    if (!record) throw new AppError("A selected credential no longer exists in this workspace", 400);
    const fields = credentialFields(record);
    resolved[id] = { provider: record.provider, apiKey: fields.apiKey ?? fields.token ?? "", fields };
  }
  return resolved;
}
