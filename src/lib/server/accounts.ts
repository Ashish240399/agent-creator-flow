import "server-only";

import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { passwordBlockedFor } from "@/lib/server/sso";
import type { SessionClaims } from "@/lib/server/session";
import { createWorkspaceRecord, ensureHomeMembership, workspaceCollections } from "@/lib/server/workspaces";

const userCollectionName = "users";
const passwordRounds = 12;
let accountIndexes: Promise<void> | undefined;

type UserRecord = {
  id: string;
  /** Raised to end every existing session (password change, sign out everywhere). */
  sessionVersion?: number;
  email: string;
  name: string;
  passwordHash: string;
  workspaceId: string;
  createdAt: Date;
};

export const credentialsSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(10).max(128),
});

export const registrationSchema = credentialsSchema.extend({
  name: z.string().trim().min(1).max(80),
});

export type RegistrationInput = z.infer<typeof registrationSchema>;
export type CredentialInput = z.infer<typeof credentialsSchema>;

async function getUserCollection() {
  const db = await getDatabase();
  accountIndexes ??= Promise.all([
    db.collection(userCollectionName).createIndex({ email: 1 }, { unique: true }),
    db.collection(userCollectionName).createIndex({ workspaceId: 1 }),
  ]).then(() => undefined);
  await accountIndexes;
  return db.collection<UserRecord>(userCollectionName);
}

export async function registerAccount(input: RegistrationInput): Promise<SessionClaims> {
  const users = await getUserCollection();

  if (await users.findOne({ email: input.email }, { projection: { _id: 1 } })) {
    throw new AppError("An account with this email already exists", 409);
  }
  if (await passwordBlockedFor(input.email)) throw new AppError("Your organization requires single sign-on. Use Sign in with SSO.", 403);

  const userId = randomUUID();
  const workspaceId = randomUUID();
  const createdAt = new Date();
  const user: UserRecord = {
    id: userId,
    email: input.email,
    name: input.name,
    passwordHash: await bcrypt.hash(input.password, passwordRounds),
    workspaceId,
    createdAt,
  };

  await createWorkspaceRecord(userId, `${input.name}'s workspace`.slice(0, 80), workspaceId);

  try {
    await users.insertOne(user);
  } catch (error) {
    const { workspaces, memberships } = await workspaceCollections();
    await workspaces.deleteOne({ id: workspaceId, ownerId: userId });
    await memberships.deleteMany({ workspaceId });
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError("An account with this email already exists", 409);
    }
    throw error;
  }

  return { userId, workspaceId, email: input.email };
}

export async function authenticateAccount(input: CredentialInput): Promise<SessionClaims> {
  const users = await getUserCollection();

  const user = await users.findOne({ email: input.email });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError("Email or password is incorrect", 401);
  }
  // Checked after the password, so this doesn't reveal which emails have accounts.
  if (await passwordBlockedFor(input.email, user.id)) throw new AppError("Your organization requires single sign-on. Use Sign in with SSO.", 403);

  await ensureHomeMembership(user.id, user.workspaceId);
  return { userId: user.id, workspaceId: user.workspaceId, email: user.email };
}

/** Changes the password and ends every other session. The caller issues a fresh cookie for this device. */
export async function changePassword(userId: string, currentPassword: unknown, newPassword: unknown): Promise<void> {
  const next = z.string().min(10, "Use at least 10 characters").max(128).parse(newPassword);
  const users = await getUserCollection();
  const user = await users.findOne({ id: userId });
  if (!user) throw new AppError("Account not found", 404);
  if (typeof currentPassword !== "string" || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError("Your current password is not right", 400);
  }
  if (next === currentPassword) throw new AppError("Choose a different password", 400);
  await users.updateOne({ id: userId }, { $set: { passwordHash: await bcrypt.hash(next, passwordRounds) }, $inc: { sessionVersion: 1 } });
}

/** Ends every session of the account; the caller issues a fresh cookie for this device. */
export async function endOtherSessions(userId: string): Promise<void> {
  await (await getUserCollection()).updateOne({ id: userId }, { $inc: { sessionVersion: 1 } });
}
