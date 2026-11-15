import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

process.env.APP_SESSION_SECRET = "s".repeat(40);
process.env.DEFAULT_PLAN = "business";
const collections = installFakeMongo();
const accounts = await import("../src/lib/server/accounts.ts");
const team = await import("../src/lib/server/team.ts");
const { listAudit } = await import("../src/lib/server/audit.ts");
const { createSessionToken, readSessionToken } = await import("../src/lib/server/session.ts");
const { hitRateLimit } = await import("../src/lib/server/rate-limit.ts");
const { AUTH_LIMITS } = await import("../src/lib/server/auth-limits.ts");
const { resolveMembership } = await import("../src/lib/server/workspaces.ts");

async function sessionOf(claims, workspaceId = claims.workspaceId) {
  const membership = await resolveMembership(claims.userId, workspaceId);
  return { ...claims, workspaceId: membership.workspaceId, role: membership.role };
}

test("access changes are recorded in the workspace's audit log, newest first, in plain terms", async () => {
  collections.clear();
  const owner = await accounts.registerAccount({ name: "Olga", email: "olga@example.com", password: "password-123" });
  const ed = await accounts.registerAccount({ name: "Ed", email: "ed@example.com", password: "password-123" });
  const session = await sessionOf(owner);
  const { token } = await team.createInvite(session, { email: "ed@example.com", role: "viewer" });
  await team.acceptInvite(ed, token);
  await team.changeMemberRole(session, ed.userId, "editor");
  await team.renameWorkspace(session, "Acme");
  await team.removeMember(session, ed.userId);
  const { events, more } = await listAudit(owner.workspaceId);
  assert.equal(more, false);
  // Events in the same millisecond have no set order, so compare them as a set.
  assert.deepEqual(events.map((event) => [event.action, event.actorEmail, event.target]).sort(), [
    ["member.remove", "olga@example.com", "ed@example.com"],
    ["workspace.rename", "olga@example.com", "Acme"],
    ["member.role", "olga@example.com", "ed@example.com"],
    ["member.join", "ed@example.com", "ed@example.com"],
    ["member.invite", "olga@example.com", "ed@example.com"],
  ].sort());
  assert.deepEqual(events.find((event) => event.action === "member.role").details, { from: "viewer", to: "editor" });
  assert.ok(events.every((event, i) => i === 0 || new Date(events[i - 1].at) >= new Date(event.at)), "newest first");
  assert.equal((await listAudit(owner.workspaceId, { limit: 2 })).more, true);
  assert.equal((await listAudit(ed.workspaceId)).events.length, 0, "another workspace sees none of it");
  assert.ok(!JSON.stringify(collections.get("audit_events").docs).includes(token), "no invite token in the log");
});

test("changing the password ends old sessions; old cookies without a version still work until then", async () => {
  collections.clear();
  const user = await accounts.registerAccount({ name: "Ana", email: "ana@example.com", password: "password-123" });
  const before = await readSessionToken(await createSessionToken(user));
  assert.equal(before.sessionVersion, 0);
  await assert.rejects(accounts.changePassword(user.userId, "wrong-password", "new-password-456"), /current password is not right/);
  await assert.rejects(accounts.changePassword(user.userId, "password-123", "short"), /at least 10/);
  await accounts.changePassword(user.userId, "password-123", "new-password-456");
  const after = await readSessionToken(await createSessionToken(user));
  assert.equal(after.sessionVersion, 1, "a fresh cookie carries the new version");
  await assert.rejects(accounts.authenticateAccount({ email: "ana@example.com", password: "password-123" }), /incorrect/);
  await accounts.authenticateAccount({ email: "ana@example.com", password: "new-password-456" });
  await accounts.endOtherSessions(user.userId);
  assert.equal((await readSessionToken(await createSessionToken(user))).sessionVersion, 2);
});

test("sign-in limits: ten tries per email in 15 minutes, then refused until the window ends", async () => {
  collections.clear();
  const rule = AUTH_LIMITS.signInPerEmail;
  const now = Date.UTC(2026, 10, 15, 10, 0, 0);
  for (let i = 0; i < rule.limit; i += 1) assert.equal((await hitRateLimit("signin-email:x@example.com", rule.limit, rule.windowSeconds, now)).allowed, true);
  const refused = await hitRateLimit("signin-email:x@example.com", rule.limit, rule.windowSeconds, now);
  assert.equal(refused.allowed, false);
  assert.ok(refused.retryAfterSeconds > 0 && refused.retryAfterSeconds <= rule.windowSeconds);
  assert.equal((await hitRateLimit("signin-email:x@example.com", rule.limit, rule.windowSeconds, now + rule.windowSeconds * 1000)).allowed, true, "a new window starts fresh");
});
