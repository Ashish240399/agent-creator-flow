import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

// Plans are tested in billing-data.test.mjs; here every owner may have several workspaces.
process.env.DEFAULT_PLAN = "business";
const collections = installFakeMongo();
const { registerAccount } = await import("../src/lib/server/accounts.ts");
const team = await import("../src/lib/server/team.ts");
const { resolveMembership, listUserWorkspaces } = await import("../src/lib/server/workspaces.ts");

/** A checked session as getSession() returns it. */
async function sessionOf(claims, workspaceId = claims.workspaceId) {
  const membership = await resolveMembership(claims.userId, workspaceId);
  return { ...claims, workspaceId: membership.workspaceId, role: membership.role };
}

async function setup() {
  collections.clear();
  const owner = await registerAccount({ name: "Olga", email: "olga@example.com", password: "password-123" });
  const ed = await registerAccount({ name: "Ed", email: "ed@example.com", password: "password-123" });
  const vi = await registerAccount({ name: "Vi", email: "vi@example.com", password: "password-123" });
  return { owner, ed, vi, ownerSession: await sessionOf(owner) };
}

async function join(ownerSession, claims, role) {
  const { token } = await team.createInvite(ownerSession, { email: claims.email, role });
  await team.acceptInvite(claims, token);
  return sessionOf(claims, ownerSession.workspaceId);
}

test("invite, accept, and the new member has the invited role", async () => {
  const { ed, ownerSession } = await setup();
  const { invite, token } = await team.createInvite(ownerSession, { email: " ED@example.com ", role: "editor" });
  assert.equal(invite.email, "ed@example.com");
  assert.ok(token.length >= 40);
  assert.ok(!JSON.stringify(collections.get("invites").docs).includes(token), "only a hash of the token is stored");
  const described = await team.describeInvite(token);
  assert.deepEqual({ ...described }, { workspaceName: "Olga's workspace", email: "ed@example.com", role: "editor", expired: false, accepted: false });
  assert.equal(await team.acceptInvite(ed, token), ownerSession.workspaceId);
  const edSession = await sessionOf(ed, ownerSession.workspaceId);
  assert.equal(edSession.role, "editor");
  await assert.rejects(team.acceptInvite(ed, token), /already used/);
  assert.deepEqual((await team.listMembers(ownerSession)).map((m) => [m.email, m.role, m.you]), [["olga@example.com", "owner", true], ["ed@example.com", "editor", false]]);
});

test("invites are refused for the wrong email, after expiry, for members, and by non-admins", async () => {
  const { ed, vi, ownerSession } = await setup();
  const { token } = await team.createInvite(ownerSession, { email: "ed@example.com", role: "viewer" });
  await assert.rejects(team.acceptInvite(vi, token), /This invite is for ed@example.com/);
  collections.get("invites").docs[0].expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(team.acceptInvite(ed, token), /expired/);
  const edSession = await join(ownerSession, ed, "editor");
  await assert.rejects(team.createInvite(ownerSession, { email: "ed@example.com", role: "viewer" }), /already a member/);
  await assert.rejects(team.createInvite(edSession, { email: "x@example.com", role: "viewer" }), /role can't/);
  await assert.rejects(team.createInvite(ownerSession, { email: "x@example.com", role: "owner" }), /Choose a role you can give/);
  await assert.rejects(team.createInvite(ownerSession, { email: "not-an-email", role: "viewer" }), /valid email/);
  await assert.rejects(team.describeInvite("nonsense"), /not valid/);
});

test("a newer invite for the same email replaces the older link; revoke removes it", async () => {
  const { ed, ownerSession } = await setup();
  const first = await team.createInvite(ownerSession, { email: "ed@example.com", role: "viewer" });
  const second = await team.createInvite(ownerSession, { email: "ed@example.com", role: "editor" });
  await assert.rejects(team.acceptInvite(ed, first.token), /not valid/);
  assert.equal((await team.listInvites(ownerSession)).length, 1);
  await team.revokeInvite(ownerSession, second.invite.id);
  await assert.rejects(team.acceptInvite(ed, second.token), /not valid/);
});

test("roles: admins manage editors and viewers, never the owner or themselves; anyone but the owner can leave", async () => {
  const { ed, vi, owner, ownerSession } = await setup();
  const edSession = await join(ownerSession, ed, "admin");
  const viSession = await join(ownerSession, vi, "viewer");
  await team.changeMemberRole(edSession, vi.userId, "editor");
  assert.equal((await sessionOf(vi, ownerSession.workspaceId)).role, "editor", "takes effect on the next request");
  await assert.rejects(team.changeMemberRole(edSession, owner.userId, "viewer"), /role can't/);
  await assert.rejects(team.changeMemberRole(edSession, ed.userId, "viewer"), /your own role/);
  await assert.rejects(team.changeMemberRole(viSession, ed.userId, "viewer"), /role can't/);
  await assert.rejects(team.removeMember(edSession, owner.userId), /owner can't be removed/);
  await team.removeMember(viSession, vi.userId);
  const after = await resolveMembership(vi.userId, ownerSession.workspaceId);
  assert.equal(after.workspaceId, vi.workspaceId, "a removed member lands in their own workspace");
});

test("workspaces: create, rename, and delete with everything in it", async () => {
  const { ed, ownerSession, owner } = await setup();
  const second = await team.createWorkspace(ownerSession, "  Sales  ");
  assert.equal(second.name, "Sales");
  const salesSession = await sessionOf(owner, second.id);
  assert.equal(salesSession.role, "owner");
  await team.renameWorkspace(salesSession, "Sales team");
  await join(salesSession, ed, "editor");
  const db = (await globalThis.__agentCreatorMongoClient).db();
  await db.collection("flows").insertOne({ id: "f1", workspaceId: second.id, name: "Flow" });
  await db.collection("flows").insertOne({ id: "f2", workspaceId: owner.workspaceId, name: "Keep" });
  await assert.rejects(team.deleteWorkspace(salesSession, "Sales"), /Type the workspace's name/);
  const edSession = await sessionOf(ed, second.id);
  await assert.rejects(team.deleteWorkspace(edSession, "Sales team"), /role can't/);
  const next = await team.deleteWorkspace(salesSession, "Sales team");
  assert.equal(next, owner.workspaceId);
  assert.deepEqual(collections.get("flows").docs.map((doc) => doc.id), ["f2"]);
  assert.equal(collections.get("memberships").docs.filter((doc) => doc.workspaceId === second.id).length, 0);
  assert.deepEqual((await listUserWorkspaces(ed.userId)).map((item) => item.id), [ed.workspaceId]);
  await assert.rejects(team.deleteWorkspace(await sessionOf(owner), "Olga's workspace"), /only workspace/);
});
