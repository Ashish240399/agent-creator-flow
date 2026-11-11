import "server-only";

import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import type { Session } from "@/lib/server/session";

const userCollectionName = "users";
const workspaceCollectionName = "workspaces";
const passwordRounds = 12;
let accountIndexes: Promise<void> | undefined;

type UserRecord = {
  id: string;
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

export async function registerAccount(input: RegistrationInput): Promise<Session> {
  const db = await getDatabase();
  const users = await getUserCollection();
  const workspaces = db.collection("workspaces");

  if (await users.findOne({ email: input.email }, { projection: { _id: 1 } })) {
    throw new AppError("An account with this email already exists", 409);
  }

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

  await workspaces.insertOne({
    id: workspaceId,
    ownerId: userId,
    name: `${input.name}'s workspace`,
    createdAt,
  });

  try {
    await users.insertOne(user);
  } catch (error) {
    await workspaces.deleteOne({ id: workspaceId, ownerId: userId });
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError("An account with this email already exists", 409);
    }
    throw error;
  }

  return { userId, workspaceId, email: input.email };
}

export async function authenticateAccount(input: CredentialInput): Promise<Session> {
  const users = await getUserCollection();

  const user = await users.findOne({ email: input.email });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError("Email or password is incorrect", 401);
  }

  return { userId: user.id, workspaceId: user.workspaceId, email: user.email };
}
