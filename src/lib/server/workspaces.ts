import "server-only";

// Workspaces and memberships (Phase 4). A user can belong to several workspaces with a role in each. Every
// workspace has exactly one owner: the account its plan and billing belong to.

import { randomUUID } from "node:crypto";
import { isRole, type Role } from "@/lib/agentflow/permissions";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

export type WorkspaceRecord = { id: string; name: string; ownerId: string; createdAt: Date; updatedAt?: Date };
export type MembershipRecord = { workspaceId: string; userId: string; role: Role; createdAt: Date; updatedAt?: Date };
export type WorkspaceSummary = { id: string; name: string; role: Role; ownerId: string };

let indexes: Promise<void> | undefined;

export async function workspaceCollections() {
  const db = await getDatabase();
  const workspaces = db.collection<WorkspaceRecord>("workspaces");
  const memberships = db.collection<MembershipRecord>("memberships");
  indexes ??= Promise.all([
    workspaces.createIndex({ id: 1 }, { unique: true }),
    workspaces.createIndex({ ownerId: 1 }),
    memberships.createIndex({ workspaceId: 1, userId: 1 }, { unique: true }),
    memberships.createIndex({ userId: 1 }),
  ]).then(() => undefined);
  await indexes;
  return { workspaces, memberships };
}

export const workspaceNameSchemaLimit = 80;

export function cleanWorkspaceName(name: unknown): string {
  const value = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!value) throw new AppError("Give the workspace a name", 400);
  if (value.length > workspaceNameSchemaLimit) throw new AppError(`Workspace names can be up to ${workspaceNameSchemaLimit} characters`, 400);
  return value;
}

/** Creates a workspace owned by `ownerId`, with them as its owner member. */
export async function createWorkspaceRecord(ownerId: string, name: string, id: string = randomUUID()): Promise<WorkspaceRecord> {
  const { workspaces, memberships } = await workspaceCollections();
  const now = new Date();
  const workspace: WorkspaceRecord = { id, name: cleanWorkspaceName(name), ownerId, createdAt: now };
  await workspaces.insertOne(workspace);
  await memberships.insertOne({ workspaceId: id, userId: ownerId, role: "owner", createdAt: now });
  return workspace;
}

/**
 * Accounts made before Phase 4 have a home workspace but no membership. Gives them their owner membership the
 * first time it is needed, so nothing has to be migrated by hand.
 */
export async function ensureHomeMembership(userId: string, homeWorkspaceId: string): Promise<void> {
  const { workspaces, memberships } = await workspaceCollections();
  if (await memberships.findOne({ userId, workspaceId: homeWorkspaceId }, { projection: { _id: 1 } })) return;
  const workspace = await workspaces.findOne({ id: homeWorkspaceId });
  if (!workspace || workspace.ownerId !== userId) return;
  await memberships.updateOne(
    { workspaceId: homeWorkspaceId, userId },
    { $setOnInsert: { workspaceId: homeWorkspaceId, userId, role: "owner", createdAt: new Date() } },
    { upsert: true },
  );
}

export async function getMembership(userId: string, workspaceId: string): Promise<MembershipRecord | null> {
  const { memberships } = await workspaceCollections();
  const membership = await memberships.findOne({ userId, workspaceId }, { projection: { _id: 0 } });
  return membership && isRole(membership.role) ? membership : null;
}

/** The user's workspaces with their role in each, their own first, then by name. */
export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  const { workspaces, memberships } = await workspaceCollections();
  const rows = await memberships.find({ userId }, { projection: { _id: 0 } }).limit(500).toArray();
  if (!rows.length) return [];
  const records = await workspaces.find({ id: { $in: rows.map((row) => row.workspaceId) } }, { projection: { _id: 0 } }).toArray();
  const byId = new Map(records.map((record) => [record.id, record]));
  return rows
    .flatMap((row) => {
      const record = byId.get(row.workspaceId);
      return record && isRole(row.role) ? [{ id: record.id, name: record.name, role: row.role, ownerId: record.ownerId }] : [];
    })
    .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner") || a.name.localeCompare(b.name));
}

export async function getWorkspace(workspaceId: string): Promise<WorkspaceRecord | null> {
  const { workspaces } = await workspaceCollections();
  return workspaces.findOne({ id: workspaceId }, { projection: { _id: 0 } });
}

/**
 * The membership a session should use: the one in `workspaceId`, else the user's home workspace, else any.
 * Null when the user has no workspace at all (deleted account).
 */
export async function resolveMembership(userId: string, workspaceId: string): Promise<MembershipRecord | null> {
  const direct = await getMembership(userId, workspaceId);
  if (direct) return direct;
  const db = await getDatabase();
  const user = await db.collection<{ id: string; workspaceId: string }>("users").findOne({ id: userId }, { projection: { _id: 0, workspaceId: 1 } });
  if (!user) return null;
  await ensureHomeMembership(userId, user.workspaceId);
  const home = await getMembership(userId, user.workspaceId);
  if (home) return home;
  const { memberships } = await workspaceCollections();
  const any = await memberships.findOne({ userId }, { projection: { _id: 0 } });
  return any && isRole(any.role) ? any : null;
}
