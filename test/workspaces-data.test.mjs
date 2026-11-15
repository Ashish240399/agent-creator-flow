import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const { registerAccount, authenticateAccount } = await import("../src/lib/server/accounts.ts");
const workspaces = await import("../src/lib/server/workspaces.ts");
const { can, permissionsOf, canManageMember, assignableRoles } = await import("../src/lib/agentflow/permissions.ts");

test("the permission matrix: each role adds to the one below", () => {
  assert.deepEqual(permissionsOf("viewer"), ["workspace:read"]);
  assert.ok(can("editor", "flows:run") && !can("editor", "credentials:manage"));
  assert.ok(can("admin", "members:manage") && !can("admin", "billing:manage"));
  assert.ok(can("owner", "billing:manage") && can("owner", "workspace:delete"));
  assert.equal(can(undefined, "workspace:read"), false);
  assert.equal(canManageMember("admin", "owner"), false);
  assert.equal(canManageMember("admin", "editor"), true);
  assert.equal(canManageMember("editor", "viewer"), false);
  assert.deepEqual(assignableRoles("editor"), []);
  assert.ok(!assignableRoles("owner").includes("owner"), "ownership is never handed out as a role");
});

test("registering creates a workspace with the user as its owner member", async () => {
  collections.clear();
  const claims = await registerAccount({ name: "Ana", email: "ana@example.com", password: "password-123" });
  const list = await workspaces.listUserWorkspaces(claims.userId);
  assert.deepEqual(list.map((item) => [item.id, item.role, item.name]), [[claims.workspaceId, "owner", "Ana's workspace"]]);
  const membership = await workspaces.resolveMembership(claims.userId, claims.workspaceId);
  assert.equal(membership.role, "owner");
});

test("accounts from before Phase 4 get their owner membership on first use", async () => {
  collections.clear();
  const claims = await registerAccount({ name: "Old", email: "old@example.com", password: "password-123" });
  collections.get("memberships").docs.length = 0;
  assert.equal(await workspaces.getMembership(claims.userId, claims.workspaceId), null);
  await authenticateAccount({ email: "old@example.com", password: "password-123" });
  assert.equal((await workspaces.getMembership(claims.userId, claims.workspaceId)).role, "owner");
  collections.get("memberships").docs.length = 0;
  assert.equal((await workspaces.resolveMembership(claims.userId, claims.workspaceId)).role, "owner", "also when only the session is checked");
});

test("a member removed from the workspace in their cookie falls back to their own workspace", async () => {
  collections.clear();
  const owner = await registerAccount({ name: "Owner", email: "owner@example.com", password: "password-123" });
  const member = await registerAccount({ name: "Member", email: "member@example.com", password: "password-123" });
  await collections.get("memberships").insertOne({ workspaceId: owner.workspaceId, userId: member.userId, role: "editor", createdAt: new Date() });
  assert.equal((await workspaces.resolveMembership(member.userId, owner.workspaceId)).role, "editor");
  const list = await workspaces.listUserWorkspaces(member.userId);
  assert.deepEqual(list.map((item) => item.role), ["owner", "editor"], "their own first");
  await collections.get("memberships").deleteOne({ workspaceId: owner.workspaceId, userId: member.userId });
  const fallback = await workspaces.resolveMembership(member.userId, owner.workspaceId);
  assert.equal(fallback.workspaceId, member.workspaceId);
  assert.equal(fallback.role, "owner");
  assert.equal(await workspaces.resolveMembership("nobody", owner.workspaceId), null);
});

test("workspace names are tidied and checked", () => {
  assert.equal(workspaces.cleanWorkspaceName("  Sales   team "), "Sales team");
  assert.throws(() => workspaces.cleanWorkspaceName(" "), /name/);
  assert.throws(() => workspaces.cleanWorkspaceName("x".repeat(81)), /80/);
});
