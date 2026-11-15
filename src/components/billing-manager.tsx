"use client";

import { ArrowLeft, Check, CreditCard, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Plan, PlanLimits } from "@/lib/agentflow/plans";

type Billing = {
  plan: Plan;
  plans: Plan[];
  usage: { predictions: number; evaluationRuns: number; seats: number; workspaces: number; flowsInWorkspace: number };
  resetsAt: string;
  billingConnected: boolean;
  canManage: boolean;
  account: { status: string; currentPeriodEnd?: string; cancelAtPeriodEnd?: boolean } | null;
};

const METERS: { key: keyof Billing["usage"]; limit: keyof PlanLimits; label: string; monthly?: boolean }[] = [
  { key: "predictions", limit: "predictionsPerMonth", label: "Messages this month", monthly: true },
  { key: "evaluationRuns", limit: "evaluationRunsPerMonth", label: "Evaluation runs this month", monthly: true },
  { key: "seats", limit: "seats", label: "Seats (people across your workspaces)" },
  { key: "workspaces", limit: "workspaces", label: "Workspaces" },
  { key: "flowsInWorkspace", limit: "flowsPerWorkspace", label: "Flows in this workspace" },
];

const number = (value: number) => value.toLocaleString("en-US");

/** The owner's plan, usage meters against its limits, and the plans to compare (Phase 4). */
export function BillingManager() {
  const router = useRouter();
  const [billing, setBilling] = useState<Billing | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void fetch("/api/billing", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (response.status === 401) throw new Error("Sign in to see your plan and usage.");
        if (!response.ok) throw new Error(body.message || "Could not load the plan");
        setBilling(body);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load the plan"));
  }, []);

  return (
    <main className="h-dvh overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-6 px-5 py-5 sm:px-8">
        <header className="flex items-center justify-between gap-4 border-b pb-5">
          <div className="flex items-center gap-3">
            <button aria-label="Back to Agentflow" className="grid size-9 place-items-center rounded-lg hover:bg-accent" onClick={() => router.push("/")} type="button"><ArrowLeft aria-hidden="true" className="size-4" /></button>
            <div>
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">WORKSPACE</p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight">Plan and usage</h1>
            </div>
          </div>
          <ThemeToggle />
        </header>

        {error && <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</div>}
        {!billing && !error && <LoaderCircle aria-label="Loading" className="mx-auto size-5 animate-spin text-primary" />}

        {billing && <>
          <section aria-labelledby="usage-title" className="grid gap-4 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold" id="usage-title">{billing.plan.label} plan</h2>
              <span className="text-xs text-muted-foreground">Monthly counts start again on {new Date(billing.resetsAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}. The plan covers every workspace its owner has.</span>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {METERS.map((meter) => {
                const used = billing.usage[meter.key];
                const limit = billing.plan.limits[meter.limit];
                const share = Math.min(1, limit ? used / limit : 1);
                return (
                  <li className="grid gap-1.5" key={meter.key}>
                    <div className="flex justify-between gap-2 text-sm"><span>{meter.label}</span><span className="tabular-nums text-muted-foreground">{number(used)} of {number(limit)}</span></div>
                    <div aria-label={`${meter.label}: ${number(used)} of ${number(limit)}`} aria-valuemax={limit} aria-valuemin={0} aria-valuenow={used} className="h-2 overflow-hidden rounded-full bg-muted" role="meter">
                      <div className={cn("h-full rounded-full", share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-amber-500" : "bg-primary")} style={{ width: `${share * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="plans-title" className="grid gap-3">
            <h2 className="font-semibold" id="plans-title">Plans</h2>
            <div className="grid gap-3 md:grid-cols-3">
              {billing.plans.map((plan) => (
                <article className={cn("grid content-start gap-3 rounded-xl border p-4", plan.id === billing.plan.id && "border-primary ring-2 ring-primary/15")} key={plan.id}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">{plan.label}</h3>
                    {plan.id === billing.plan.id && <Badge>Current</Badge>}
                  </div>
                  <p className="text-2xl font-semibold tabular-nums">${plan.priceMonthlyUsd}<span className="text-sm font-normal text-muted-foreground"> / month</span></p>
                  <p className="text-sm text-muted-foreground">{plan.summary}</p>
                  <ul className="grid gap-1 text-sm">
                    <li className="flex gap-2"><Check aria-hidden="true" className="size-4 shrink-0 text-primary" />{number(plan.limits.predictionsPerMonth)} messages a month</li>
                    <li className="flex gap-2"><Check aria-hidden="true" className="size-4 shrink-0 text-primary" />{plan.limits.seats} seats, {plan.limits.workspaces} workspace{plan.limits.workspaces === 1 ? "" : "s"}</li>
                    <li className="flex gap-2"><Check aria-hidden="true" className="size-4 shrink-0 text-primary" />{number(plan.limits.flowsPerWorkspace)} flows per workspace</li>
                    <li className="flex gap-2"><Check aria-hidden="true" className="size-4 shrink-0 text-primary" />{number(plan.limits.evaluationRunsPerMonth)} evaluation runs a month</li>
                    {plan.id === "business" && <li className="flex gap-2"><Check aria-hidden="true" className="size-4 shrink-0 text-primary" />Single sign-on</li>}
                  </ul>
                </article>
              ))}
            </div>
            <p className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
              <CreditCard aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {billing.billingConnected
                ? billing.canManage ? "Change or cancel your plan from here." : "Only the workspace owner can change the plan."
                : "Online payments aren't connected yet, so plans can't be bought here. Until they are, the app's operator sets the plan everyone gets."}
            </p>
          </section>
        </>}
      </div>
    </main>
  );
}
