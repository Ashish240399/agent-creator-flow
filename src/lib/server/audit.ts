import "server-only";

// Audit log (Phase 4): who changed access or secrets in a workspace, and when. Admins and the owner read it on the
// Team page. Events are kept for a year. Recording never fails the action it describes.

import { randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/server/mongo";

export const AUDIT_ACTIONS = [
  "workspace.create", "workspace.rename", "workspace.delete",
  "member.invite", "member.join", "member.role", "member.remove", "member.leave", "invite.revoke",
  "sso.update", "sso.delete", "sso.domain.add", "sso.domain.verify", "sso.domain.remove", "sso.signin",
  "credential.create", "credential.update", "credential.delete",
  "apikey.create", "apikey.update", "apikey.delete",
  "account.password", "account.signout_all",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditEvent = {
  id: string;
  workspaceId: string;
  actorId: string;
  actorEmail: string;
  action: AuditAction;
  /** What it was done to, in words: an email, a credential name, a domain. Never a secret. */
  target: string;
  details?: Record<string, string | number | boolean>;
  at: Date;
};

const KEEP_SECONDS = 365 * 24 * 60 * 60;
let indexes: Promise<void> | undefined;

async function collection() {
  const events = (await getDatabase()).collection<AuditEvent>("audit_events");
  indexes ??= Promise.all([
    events.createIndex({ workspaceId: 1, at: -1 }),
    events.createIndex({ at: 1 }, { expireAfterSeconds: KEEP_SECONDS }),
  ]).then(() => undefined);
  await indexes;
  return events;
}

type Actor = { userId: string; email: string; workspaceId: string };

export async function recordAudit(actor: Actor, action: AuditAction, target: string, details?: AuditEvent["details"]): Promise<void> {
  try {
    await (await collection()).insertOne({
      id: randomUUID(),
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      actorEmail: actor.email,
      action,
      target: target.slice(0, 300),
      ...(details ? { details } : {}),
      at: new Date(),
    });
  } catch {
    // The change itself already happened; a missing log line must not undo or fail it.
  }
}

/** Newest first, a page at a time. `before` is the `at` of the last event of the previous page. */
export async function listAudit(workspaceId: string, options: { before?: Date; limit?: number; action?: string } = {}): Promise<{ events: Omit<AuditEvent, "workspaceId">[]; more: boolean }> {
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));
  const filter: Record<string, unknown> = { workspaceId };
  if (options.before) filter.at = { $lt: options.before };
  if (options.action && (AUDIT_ACTIONS as readonly string[]).includes(options.action)) filter.action = options.action;
  const rows = await (await collection()).find(filter, { projection: { _id: 0, workspaceId: 0 } }).sort({ at: -1 }).limit(limit + 1).toArray();
  return { events: rows.slice(0, limit), more: rows.length > limit };
}
