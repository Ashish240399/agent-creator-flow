import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const { registerAccount } = await import("../src/lib/server/accounts.ts");
const billing = await import("../src/lib/server/billing.ts");
const team = await import("../src/lib/server/team.ts");
const { createFlow } = await import("../src/lib/server/flows.ts");
const { resolveMembership } = await import("../src/lib/server/workspaces.ts");
const { PLANS, usageMonth, nextUsageReset } = await import("../src/lib/agentflow/plans.ts");

const flowData = { nodes: [{ id: "start-1", type: "agentFlowNode", position: { x: 0, y: 0 }, data: { label: "Start", nodeType: "start", config: {} } }], edges: [] };
async function sessionOf(claims, workspaceId = claims.workspaceId) {
  const membership = await resolveMembership(claims.userId, workspaceId);
  return { ...claims, workspaceId: membership.workspaceId, role: membership.role };
}
let counter = 0;
async function account(name = `user${++counter}`) {
  return registerAccount({ name, email: `${name}@example.com`, password: "password-123" });
}

test("plans: months and resets are in UTC; each plan gives at least the one below", () => {
  assert.equal(usageMonth(new Date("2026-12-31T23:59:59Z")), "2026-12");
  assert.equal(nextUsageReset(new Date("2026-12-15T00:00:00Z")).toISOString(), "2027-01-01T00:00:00.000Z");
  for (const key of Object.keys(PLANS.free.limits)) {
    assert.ok(PLANS.pro.limits[key] >= PLANS.free.limits[key] && PLANS.business.limits[key] >= PLANS.pro.limits[key], key);
  }
});

test("an owner is on Free until a subscription is active; past_due keeps the plan, canceled drops it", async () => {
  collections.clear(); delete process.env.DEFAULT_PLAN;
  const owner = await account();
  assert.equal((await billing.planOf(owner.userId)).id, "free");
  await billing.saveBillingAccount(owner.userId, { plan: "pro", status: "active" });
  assert.equal((await billing.planOf(owner.userId)).id, "pro");
  await billing.saveBillingAccount(owner.userId, { status: "past_due" });
  assert.equal((await billing.planOf(owner.userId)).id, "pro");
  await billing.saveBillingAccount(owner.userId, { status: "canceled" });
  assert.equal((await billing.planOf(owner.userId)).id, "free");
  process.env.DEFAULT_PLAN = "business";
  assert.equal((await billing.planOf(owner.userId)).id, "business", "the operator's default applies without a subscription");
  await billing.saveBillingAccount(owner.userId, { plan: "pro", status: "active" });
  assert.equal((await billing.planOf(owner.userId)).id, "business", "a paid plan never gives less than the default");
  delete process.env.DEFAULT_PLAN;
});

test("messages are counted per owner across workspaces and refused at the limit", async () => {
  collections.clear();
  const owner = await account();
  const limit = PLANS.free.limits.predictionsPerMonth;
  for (let i = 0; i < limit; i += 1) await billing.consumeUsage(owner.workspaceId, "predictions");
  await assert.rejects(billing.consumeUsage(owner.workspaceId, "predictions"), (error) => error.status === 402 && /500 messages a month/.test(error.message));
  const summary = await billing.usageSummary(owner.workspaceId);
  assert.equal(summary.usage.predictions, limit, "a refused message isn't counted");
  await billing.saveBillingAccount(owner.userId, { plan: "pro", status: "active" });
  await billing.consumeUsage(owner.workspaceId, "predictions");
  assert.equal((await billing.usageSummary(owner.workspaceId)).usage.predictions, limit + 1, "upgrading lifts the limit at once");
});

test("flows per workspace: new, imported and duplicated flows all count", async () => {
  collections.clear();
  const owner = await account();
  for (let i = 0; i < PLANS.free.limits.flowsPerWorkspace; i += 1) await createFlow(owner.workspaceId, { name: `Flow ${i}`, flowData });
  await assert.rejects(createFlow(owner.workspaceId, { name: "One more", flowData }), /allows 10 flows/);
});

test("workspaces and seats: the Free plan's limits, then a Pro team of three in two workspaces", async () => {
  collections.clear();
  const owner = await account("olga");
  const ownerSession = await sessionOf(owner);
  await assert.rejects(team.createWorkspace(ownerSession, "Second"), /allows 1 workspace/);
  const ed = await account("ed");
  const vi = await account("vi");
  await team.createInvite(ownerSession, { email: ed.email, role: "editor" });
  await assert.rejects(team.createInvite(ownerSession, { email: vi.email, role: "viewer" }), /2 seats/, "an open invite holds a seat");

  // The gate: a paying team of three with different roles works in two workspaces under quota.
  await billing.saveBillingAccount(owner.userId, { plan: "pro", status: "active" });
  const second = await team.createWorkspace(ownerSession, "Second");
  const secondSession = await sessionOf(owner, second.id);
  for (const [claims, role, session] of [[ed, "editor", ownerSession], [vi, "viewer", ownerSession], [ed, "admin", secondSession], [vi, "editor", secondSession]]) {
    const { token } = await team.createInvite(session, { email: claims.email, role });
    await team.acceptInvite(claims, token);
  }
  assert.equal((await sessionOf(vi, owner.workspaceId)).role, "viewer");
  assert.equal((await sessionOf(vi, second.id)).role, "editor");
  const summary = await billing.usageSummary(second.id);
  assert.equal(summary.plan.id, "pro");
  assert.equal(summary.usage.seats, 3, "the same people in two workspaces take one seat each");
  assert.equal(summary.usage.workspaces, 2);
  await billing.consumeUsage(second.id, "predictions");
  await billing.consumeUsage(owner.workspaceId, "predictions");
  assert.equal((await billing.usageSummary(owner.workspaceId)).usage.predictions, 2, "usage is shared across the owner's workspaces");
});
