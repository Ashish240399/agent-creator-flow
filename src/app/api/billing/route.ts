import { PLANS } from "@/lib/agentflow/plans";
import { usageSummary } from "@/lib/server/billing";
import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The active workspace owner's plan, this month's usage, every plan's limits, and whether online billing is set up. */
export async function GET() {
  try {
    const session = await requireSession();
    return Response.json({
      ...(await usageSummary(session.workspaceId)),
      plans: Object.values(PLANS),
      // Online payments are not connected yet: the Stripe Marketplace integration still has to be installed.
      billingConnected: false,
      canManage: session.role === "owner",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
