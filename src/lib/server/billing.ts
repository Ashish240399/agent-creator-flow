import "server-only";

// Plans, usage metering and quotas (Phase 4). The plan belongs to a workspace's owner and covers all the
// workspaces they own. Stripe sets the plan through its webhook (src/lib/server/stripe.ts); without Stripe every
// owner is on DEFAULT_PLAN (free unless the operator sets it).

import { isPlanId, nextUsageReset, PLAN_IDS, PLANS, USAGE_LIMIT_KEY, usageMonth, type Plan, type PlanId, type UsageKind } from "@/lib/agentflow/plans";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { workspaceCollections, type WorkspaceRecord } from "@/lib/server/workspaces";

export type SubscriptionStatus = "active" | "trialing" | "past_due" | "canceled" | "incomplete" | "incomplete_expired" | "unpaid" | "paused";

export type BillingAccount = {
  ownerId: string;
  plan: PlanId;
  status: SubscriptionStatus;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  updatedAt: Date;
};

type UsageCounter = { ownerId: string; month: string; predictions: number; evaluationRuns: number };

/** Statuses that keep the paid plan. past_due keeps it while Stripe retries the payment. */
const PAID_STATUSES: SubscriptionStatus[] = ["active", "trialing", "past_due"];

export function defaultPlan(): PlanId {
  const value = process.env.DEFAULT_PLAN?.trim().toLowerCase();
  return isPlanId(value) ? value : "free";
}

let indexes: Promise<void> | undefined;
async function collections() {
  const db = await getDatabase();
  const accounts = db.collection<BillingAccount>("billing_accounts");
  const usage = db.collection<UsageCounter>("usage_counters");
  indexes ??= Promise.all([
    accounts.createIndex({ ownerId: 1 }, { unique: true }),
    accounts.createIndex({ stripeCustomerId: 1 }),
    usage.createIndex({ ownerId: 1, month: 1 }, { unique: true }),
  ]).then(() => undefined);
  await indexes;
  return { accounts, usage };
}

export async function getBillingAccount(ownerId: string): Promise<BillingAccount | null> {
  const { accounts } = await collections();
  return accounts.findOne({ ownerId }, { projection: { _id: 0 } });
}

/** The plan in force for an owner: their paid plan while the subscription is in good standing, else the default. */
export async function planOf(ownerId: string): Promise<Plan> {
  const account = await getBillingAccount(ownerId);
  if (account && isPlanId(account.plan) && PAID_STATUSES.includes(account.status)) {
    // A paid plan never gives less than the default the operator chose (DEFAULT_PLAN).
    return PLAN_IDS.indexOf(account.plan) >= PLAN_IDS.indexOf(defaultPlan()) ? PLANS[account.plan] : PLANS[defaultPlan()];
  }
  return PLANS[defaultPlan()];
}

export async function saveBillingAccount(ownerId: string, update: Partial<Omit<BillingAccount, "ownerId" | "updatedAt">>): Promise<void> {
  const { accounts } = await collections();
  await accounts.updateOne(
    { ownerId },
    { $set: { ...update, updatedAt: new Date() }, $setOnInsert: { ownerId, ...(update.plan ? {} : { plan: defaultPlan() }), ...(update.status ? {} : { status: "active" as const }) } },
    { upsert: true },
  );
}

async function ownerOf(workspaceId: string): Promise<string> {
  const { workspaces } = await workspaceCollections();
  const workspace = await workspaces.findOne({ id: workspaceId }, { projection: { _id: 0, ownerId: 1 } });
  if (!workspace) throw new AppError("Workspace not found", 404);
  return workspace.ownerId;
}

function quotaError(message: string): AppError {
  // 402 Payment Required: the caller can fix it by upgrading.
  return new AppError(message, 402);
}

/**
 * Counts one unit of monthly usage for the workspace's owner, or refuses with 402 when the plan's limit is
 * reached. The increment only happens while under the limit, in one update, so concurrent runs can't overshoot.
 */
export async function consumeUsage(workspaceId: string, kind: UsageKind): Promise<void> {
  const ownerId = await ownerOf(workspaceId);
  const plan = await planOf(ownerId);
  const limit = plan.limits[USAGE_LIMIT_KEY[kind]];
  const month = usageMonth();
  const { usage } = await collections();
  await usage.updateOne({ ownerId, month }, { $setOnInsert: { ownerId, month, predictions: 0, evaluationRuns: 0 } }, { upsert: true });
  const result = await usage.updateOne({ ownerId, month, [kind]: { $lt: limit } }, { $inc: { [kind]: 1 } });
  if (!result.matchedCount) {
    const what = kind === "predictions" ? "messages" : "evaluation runs";
    throw quotaError(`This workspace's ${plan.label} plan allows ${limit.toLocaleString("en-US")} ${what} a month, and they're used up. Upgrade the plan, or wait until ${nextUsageReset().toISOString().slice(0, 10)}.`);
  }
}

/** Refuses a new flow when the workspace is at its plan's flow limit. */
export async function checkFlowQuota(workspaceId: string, adding = 1): Promise<void> {
  const plan = await planOf(await ownerOf(workspaceId));
  const count = await (await getDatabase()).collection("flows").countDocuments({ workspaceId });
  if (count + adding > plan.limits.flowsPerWorkspace) {
    throw quotaError(`The ${plan.label} plan allows ${plan.limits.flowsPerWorkspace} flows in a workspace. Delete some, or upgrade the plan.`);
  }
}

/** Refuses another workspace when the owner is at their plan's workspace limit. */
export async function checkWorkspaceQuota(ownerId: string): Promise<void> {
  const plan = await planOf(ownerId);
  const { workspaces } = await workspaceCollections();
  if (await workspaces.countDocuments({ ownerId }) >= plan.limits.workspaces) {
    throw quotaError(`The ${plan.label} plan allows ${plan.limits.workspaces} workspace${plan.limits.workspaces === 1 ? "" : "s"}. Upgrade to add more.`);
  }
}

/** Everyone in any of the owner's workspaces, the owner included. */
async function seatHolders(ownerId: string): Promise<Set<string>> {
  const { workspaces, memberships } = await workspaceCollections();
  const owned = (await workspaces.find({ ownerId }, { projection: { _id: 0, id: 1 } }).toArray()).map((item) => item.id);
  const rows = owned.length ? await memberships.find({ workspaceId: { $in: owned } }, { projection: { _id: 0, userId: 1 } }).toArray() : [];
  return new Set([ownerId, ...rows.map((row) => row.userId)]);
}

/**
 * Refuses a new person when every seat is taken. Someone already in another of the owner's workspaces doesn't
 * take a new seat. Open invites count too, so a team can't over-invite and accept later.
 */
export async function checkSeatQuota(workspace: WorkspaceRecord, email: string): Promise<void> {
  const plan = await planOf(workspace.ownerId);
  const db = await getDatabase();
  const person = await db.collection<{ id: string }>("users").findOne({ email }, { projection: { _id: 0, id: 1 } });
  const holders = await seatHolders(workspace.ownerId);
  if (person && holders.has(person.id)) return;
  const { workspaces } = await workspaceCollections();
  const owned = (await workspaces.find({ ownerId: workspace.ownerId }, { projection: { _id: 0, id: 1 } }).toArray()).map((item) => item.id);
  const pending = await db.collection<{ email: string; workspaceId: string }>("invites").find({ workspaceId: { $in: owned }, acceptedAt: { $exists: false }, expiresAt: { $gte: new Date() } }, { projection: { _id: 0, email: 1 } }).toArray();
  const invited = new Set(pending.map((item) => item.email).filter((item) => item !== email));
  if (holders.size + invited.size + 1 > plan.limits.seats) {
    throw quotaError(`The ${plan.label} plan has ${plan.limits.seats} seats across your workspaces, and they're all taken or invited. Upgrade for more.`);
  }
}

export type UsageSummary = {
  plan: Plan;
  account: Pick<BillingAccount, "status" | "currentPeriodEnd" | "cancelAtPeriodEnd"> & { hasCustomer: boolean } | null;
  usage: { predictions: number; evaluationRuns: number; seats: number; workspaces: number; flowsInWorkspace: number };
  resetsAt: string;
};

/** What the billing page shows for the active workspace's owner. */
export async function usageSummary(workspaceId: string): Promise<UsageSummary> {
  const ownerId = await ownerOf(workspaceId);
  const [plan, account] = await Promise.all([planOf(ownerId), getBillingAccount(ownerId)]);
  const { usage } = await collections();
  const counter = await usage.findOne({ ownerId, month: usageMonth() }, { projection: { _id: 0 } });
  const { workspaces } = await workspaceCollections();
  const db = await getDatabase();
  return {
    plan,
    account: account ? { status: account.status, currentPeriodEnd: account.currentPeriodEnd, cancelAtPeriodEnd: account.cancelAtPeriodEnd, hasCustomer: Boolean(account.stripeCustomerId) } : null,
    usage: {
      predictions: counter?.predictions ?? 0,
      evaluationRuns: counter?.evaluationRuns ?? 0,
      seats: (await seatHolders(ownerId)).size,
      workspaces: await workspaces.countDocuments({ ownerId }),
      flowsInWorkspace: await db.collection("flows").countDocuments({ workspaceId }),
    },
    resetsAt: nextUsageReset().toISOString(),
  };
}
