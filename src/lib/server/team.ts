import "server-only";

// Members, invites and workspace management (Phase 4). Every function takes the acting session and checks the
// role itself, so routes stay thin and the rules live in one place.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { assignableRoles, can, canManageMember, isRole, type Role } from "@/lib/agentflow/permissions";
import { recordAudit } from "@/lib/server/audit";
import { checkSeatQuota, checkWorkspaceQuota } from "@/lib/server/billing";
import { deleteDocumentStore, listDocumentStores } from "@/lib/server/document-stores";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import type { Session } from "@/lib/server/session";
import { cleanWorkspaceName, createWorkspaceRecord, listUserWorkspaces, workspaceCollections, type WorkspaceRecord } from "@/lib/server/workspaces";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PENDING_INVITES = 100;

export type InviteRecord = {
  id: string;
  /** SHA-256 of the token in the link; the token itself is shown once. */
  tokenHash: string;
  workspaceId: string;
  email: string;
  role: Role;
  invitedBy: string;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt?: Date;
  acceptedBy?: string;
};

export type MemberView = { userId: string; name: string; email: string; role: Role; joinedAt: string; you: boolean };
export type InviteView = { id: string; email: string; role: Role; createdAt: string; expiresAt: string; expired: boolean };


function forbid(message = "Your role can't do this in this workspace"): never {
  throw new AppError(message, 403);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function normalizeEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new AppError("Enter a valid email address", 400);
  return email;
}

async function users() {
  return (await getDatabase()).collection<{ id: string; email: string; name: string; workspaceId: string }>("users");
}

async function inviteCollection() {
  const collection = (await getDatabase()).collection<InviteRecord>("invites");
  await collection.createIndex({ tokenHash: 1 }, { unique: true });
  await collection.createIndex({ workspaceId: 1, email: 1 });
  return collection;
}

async function requireWorkspace(workspaceId: string): Promise<WorkspaceRecord> {
  const { workspaces } = await workspaceCollections();
  const workspace = await workspaces.findOne({ id: workspaceId }, { projection: { _id: 0 } });
  if (!workspace) throw new AppError("Workspace not found", 404);
  return workspace;
}

// ---- Members ----

export async function listMembers(session: Session): Promise<MemberView[]> {
  const { memberships } = await workspaceCollections();
  const rows = await memberships.find({ workspaceId: session.workspaceId }, { projection: { _id: 0 } }).limit(1000).toArray();
  const people = await (await users()).find({ id: { $in: rows.map((row) => row.userId) } }, { projection: { _id: 0, id: 1, email: 1, name: 1 } }).toArray();
  const byId = new Map(people.map((person) => [person.id, person]));
  const order: Record<Role, number> = { owner: 0, admin: 1, editor: 2, viewer: 3 };
  return rows
    .filter((row) => isRole(row.role))
    .map((row) => ({
      userId: row.userId,
      name: byId.get(row.userId)?.name ?? "",
      email: byId.get(row.userId)?.email ?? "(deleted account)",
      role: row.role,
      joinedAt: new Date(row.createdAt).toISOString(),
      you: row.userId === session.userId,
    }))
    .sort((a, b) => order[a.role] - order[b.role] || a.email.localeCompare(b.email));
}

export async function changeMemberRole(session: Session, userId: string, role: unknown): Promise<void> {
  if (!isRole(role)) throw new AppError("Choose a role", 400);
  const { memberships } = await workspaceCollections();
  const target = await memberships.findOne({ workspaceId: session.workspaceId, userId });
  if (!target) throw new AppError("Member not found", 404);
  if (userId === session.userId) forbid("You can't change your own role");
  if (!canManageMember(session.role, target.role) || !assignableRoles(session.role).includes(role)) forbid();
  await memberships.updateOne({ workspaceId: session.workspaceId, userId }, { $set: { role, updatedAt: new Date() } });
  await recordAudit(session, "member.role", await emailOf(userId), { from: target.role, to: role });
}

async function emailOf(userId: string): Promise<string> {
  return (await (await users()).findOne({ id: userId }, { projection: { _id: 0, email: 1 } }))?.email ?? userId;
}

/** Removes a member, or lets someone leave. The owner can't leave or be removed; they delete the workspace instead. */
export async function removeMember(session: Session, userId: string): Promise<void> {
  const { memberships } = await workspaceCollections();
  const target = await memberships.findOne({ workspaceId: session.workspaceId, userId });
  if (!target) throw new AppError("Member not found", 404);
  if (target.role === "owner") forbid("The owner can't be removed. Delete the workspace instead.");
  if (userId !== session.userId && !canManageMember(session.role, target.role)) forbid();
  await memberships.deleteOne({ workspaceId: session.workspaceId, userId });
  if (userId === session.userId) await recordAudit(session, "member.leave", session.email);
  else await recordAudit(session, "member.remove", await emailOf(userId), { role: target.role });
}

// ---- Invites ----

/** Creates an invite and returns its one-time token. Inviting an existing member is refused. */
export async function createInvite(session: Session, input: { email: unknown; role: unknown }): Promise<{ invite: InviteView; token: string }> {
  if (!can(session.role, "members:manage")) forbid();
  const email = normalizeEmail(input.email);
  if (!isRole(input.role) || !assignableRoles(session.role).includes(input.role)) throw new AppError("Choose a role you can give", 400);
  const workspace = await requireWorkspace(session.workspaceId);
  const person = await (await users()).findOne({ email }, { projection: { _id: 0, id: 1 } });
  const { memberships } = await workspaceCollections();
  if (person && await memberships.findOne({ workspaceId: workspace.id, userId: person.id }, { projection: { _id: 1 } })) {
    throw new AppError(`${email} is already a member`, 409);
  }
  await checkSeatQuota(workspace, email);
  const invites = await inviteCollection();
  if (await invites.countDocuments({ workspaceId: workspace.id, acceptedAt: { $exists: false } }) >= MAX_PENDING_INVITES) {
    throw new AppError(`A workspace can have up to ${MAX_PENDING_INVITES} open invites`, 400);
  }
  // A new invite for the same email replaces the old one, so only the latest link works.
  await invites.deleteMany({ workspaceId: workspace.id, email, acceptedAt: { $exists: false } });
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const record: InviteRecord = { id: randomUUID(), tokenHash: hashToken(token), workspaceId: workspace.id, email, role: input.role, invitedBy: session.userId, createdAt: now, expiresAt: new Date(now.getTime() + INVITE_TTL_MS) };
  await invites.insertOne(record);
  await recordAudit(session, "member.invite", email, { role: input.role });
  return { invite: inviteView(record), token };
}

function inviteView(record: InviteRecord): InviteView {
  return { id: record.id, email: record.email, role: record.role, createdAt: new Date(record.createdAt).toISOString(), expiresAt: new Date(record.expiresAt).toISOString(), expired: new Date(record.expiresAt).getTime() < Date.now() };
}

export async function listInvites(session: Session): Promise<InviteView[]> {
  if (!can(session.role, "members:manage")) forbid();
  const invites = await inviteCollection();
  const rows = await invites.find({ workspaceId: session.workspaceId, acceptedAt: { $exists: false } }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(MAX_PENDING_INVITES).toArray();
  return rows.map(inviteView);
}

export async function revokeInvite(session: Session, inviteId: string): Promise<void> {
  if (!can(session.role, "members:manage")) forbid();
  const invites = await inviteCollection();
  const invite = await invites.findOne({ workspaceId: session.workspaceId, id: inviteId, acceptedAt: { $exists: false } });
  if (!invite) throw new AppError("Invite not found", 404);
  await invites.deleteOne({ workspaceId: session.workspaceId, id: inviteId });
  await recordAudit(session, "invite.revoke", invite.email);
}

/** What the invite page shows before accepting. Never says who else is in the workspace. */
export async function describeInvite(token: string): Promise<{ workspaceName: string; email: string; role: Role; expired: boolean; accepted: boolean }> {
  const invite = await (await inviteCollection()).findOne({ tokenHash: hashToken(token) }, { projection: { _id: 0 } });
  if (!invite) throw new AppError("This invite link is not valid. Ask for a new one.", 404);
  const workspace = await requireWorkspace(invite.workspaceId);
  return { workspaceName: workspace.name, email: invite.email, role: invite.role, expired: new Date(invite.expiresAt).getTime() < Date.now(), accepted: Boolean(invite.acceptedAt) };
}

/** Joins the invite's workspace. The signed-in account must have the invited email. Returns the workspace ID. */
export async function acceptInvite(claims: { userId: string; email: string }, token: string): Promise<string> {
  const invites = await inviteCollection();
  const invite = await invites.findOne({ tokenHash: hashToken(token) });
  if (!invite || invite.acceptedAt) throw new AppError("This invite link is not valid or was already used. Ask for a new one.", 404);
  if (new Date(invite.expiresAt).getTime() < Date.now()) throw new AppError("This invite has expired. Ask for a new one.", 410);
  if (invite.email !== claims.email.toLowerCase()) throw new AppError(`This invite is for ${invite.email}. Sign in with that email to accept it.`, 403);
  const workspace = await requireWorkspace(invite.workspaceId);
  const { memberships } = await workspaceCollections();
  if (!await memberships.findOne({ workspaceId: workspace.id, userId: claims.userId }, { projection: { _id: 1 } })) {
    await checkSeatQuota(workspace, invite.email);
    await memberships.insertOne({ workspaceId: workspace.id, userId: claims.userId, role: invite.role, createdAt: new Date() });
    await recordAudit({ ...claims, workspaceId: workspace.id }, "member.join", claims.email, { role: invite.role });
  }
  await invites.updateOne({ id: invite.id }, { $set: { acceptedAt: new Date(), acceptedBy: claims.userId } });
  return workspace.id;
}

// ---- Workspaces ----

export async function createWorkspace(session: Pick<Session, "userId">, name: unknown): Promise<WorkspaceRecord> {
  const clean = cleanWorkspaceName(name);
  await checkWorkspaceQuota(session.userId);
  const workspace = await createWorkspaceRecord(session.userId, clean);
  if ("email" in session && typeof session.email === "string") await recordAudit({ userId: session.userId, email: session.email, workspaceId: workspace.id }, "workspace.create", workspace.name);
  return workspace;
}

export async function renameWorkspace(session: Session, name: unknown): Promise<WorkspaceRecord> {
  if (!can(session.role, "workspace:manage")) forbid();
  const clean = cleanWorkspaceName(name);
  const { workspaces } = await workspaceCollections();
  const before = await requireWorkspace(session.workspaceId);
  await workspaces.updateOne({ id: session.workspaceId }, { $set: { name: clean, updatedAt: new Date() } });
  await recordAudit(session, "workspace.rename", clean, { from: before.name });
  return requireWorkspace(session.workspaceId);
}

/** Collections whose records belong to one workspace and go when it is deleted. */
export const WORKSPACE_COLLECTIONS = [
  "flows", "chat_messages", "chat_feedback", "executions", "credentials", "workspace_variables", "api_keys",
  "workspace_tools", "custom_templates", "invites", "memberships", "jobs", "sso_connections",
  "analytics_status", "eval_datasets", "eval_runs", "eval_results",
];

/**
 * Deletes the workspace and everything in it. Only its owner may, and not their last workspace: every account
 * keeps at least one. Returns the workspace the session should switch to.
 */
export async function deleteWorkspace(session: Session, confirmName: unknown): Promise<string> {
  if (!can(session.role, "workspace:delete")) forbid();
  const workspace = await requireWorkspace(session.workspaceId);
  if (typeof confirmName !== "string" || confirmName.trim() !== workspace.name) throw new AppError("Type the workspace's name to confirm", 400);
  const others = (await listUserWorkspaces(session.userId)).filter((item) => item.id !== workspace.id);
  const next = others.find((item) => item.role === "owner") ?? others[0];
  if (!next) throw new AppError("This is your only workspace. Create another one before deleting it.", 400);
  for (const store of await listDocumentStores(workspace.id)) await deleteDocumentStore(workspace.id, store.id);
  const db = await getDatabase();
  for (const name of WORKSPACE_COLLECTIONS) await db.collection(name).deleteMany({ workspaceId: workspace.id });
  const { workspaces } = await workspaceCollections();
  await workspaces.deleteOne({ id: workspace.id });
  // Accounts whose home was this workspace move to another of theirs.
  const people = await users();
  for (const person of await people.find({ workspaceId: workspace.id }, { projection: { _id: 0, id: 1 } }).toArray()) {
    const theirs = (await listUserWorkspaces(person.id))[0];
    if (theirs) await people.updateOne({ id: person.id }, { $set: { workspaceId: theirs.id } });
  }
  // Its own log is gone with it, so the deletion is recorded in the workspace the owner moves to.
  await recordAudit({ ...session, workspaceId: next.id }, "workspace.delete", workspace.name);
  return next.id;
}
