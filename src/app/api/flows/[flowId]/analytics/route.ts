import { z } from "zod";
import { ANALYTICS_PROVIDERS, type AnalyticsProvider } from "@/lib/agentflow/credential-types";
import { flowConfigSchema } from "@/lib/agentflow/flow-config";
import { analyticsStatus, sendTestTrace } from "@/lib/server/analytics";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getFlow } from "@/lib/server/flows";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ flowId: string }> };

/** Whether the last trace to each provider arrived. */
export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { flowId } = await params;
    if (!await getFlow(session.workspaceId, flowId)) return errorJson(404, "Flow not found");
    return Response.json({ status: await analyticsStatus(session.workspaceId, flowId) });
  } catch (error) { return errorResponse(error); }
}

const testSchema = z.object({
  provider: z.enum(ANALYTICS_PROVIDERS as [AnalyticsProvider, ...AnalyticsProvider[]]),
  /** The settings as they are in the dialog, saved or not, so a credential can be checked before saving. */
  analytics: flowConfigSchema.shape.analytics,
});

/** Sends a sample trace with the given settings and reports whether the provider accepted it. */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    const { flowId } = await params;
    const flow = await getFlow(session.workspaceId, flowId);
    if (!flow) return errorJson(404, "Flow not found");
    const input = testSchema.parse(await request.json());
    await sendTestTrace(session.workspaceId, flowId, flow.name, input.provider, input.analytics[input.provider]);
    return Response.json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
