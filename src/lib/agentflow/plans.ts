// Plans and their limits (Phase 4). A plan belongs to a workspace owner's account and covers every workspace they
// own. These prices and limits are defaults: review them before charging anyone. No server imports.

export const PLAN_IDS = ["free", "pro", "business"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export type PlanLimits = {
  /** Workspaces the owner may have. */
  workspaces: number;
  /** Distinct people across all the owner's workspaces, the owner included. */
  seats: number;
  /** Flows and assistants in one workspace. */
  flowsPerWorkspace: number;
  /** Messages (prediction runs) per calendar month (UTC) across all the owner's workspaces. */
  predictionsPerMonth: number;
  /** Evaluation runs per calendar month across all the owner's workspaces. */
  evaluationRunsPerMonth: number;
};

export type Plan = { id: PlanId; label: string; priceMonthlyUsd: number; summary: string; limits: PlanLimits };

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    label: "Free",
    priceMonthlyUsd: 0,
    summary: "For trying things out on your own.",
    limits: { workspaces: 1, seats: 2, flowsPerWorkspace: 10, predictionsPerMonth: 500, evaluationRunsPerMonth: 5 },
  },
  pro: {
    id: "pro",
    label: "Pro",
    priceMonthlyUsd: 39,
    summary: "For a small team shipping agents.",
    limits: { workspaces: 3, seats: 10, flowsPerWorkspace: 100, predictionsPerMonth: 20_000, evaluationRunsPerMonth: 200 },
  },
  business: {
    id: "business",
    label: "Business",
    priceMonthlyUsd: 149,
    summary: "For larger teams, with single sign-on.",
    limits: { workspaces: 20, seats: 50, flowsPerWorkspace: 1000, predictionsPerMonth: 200_000, evaluationRunsPerMonth: 2000 },
  },
};

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

/** Single sign-on is a Business feature. */
export function planHasSso(plan: PlanId): boolean {
  return plan === "business";
}

/** The metering month, e.g. "2026-11", in UTC so every server agrees. */
export function usageMonth(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

/** The first moment of the next metering month, when monthly usage starts again. */
export function nextUsageReset(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

export type UsageKind = "predictions" | "evaluationRuns";

export const USAGE_LIMIT_KEY: Record<UsageKind, keyof PlanLimits> = {
  predictions: "predictionsPerMonth",
  evaluationRuns: "evaluationRunsPerMonth",
};
