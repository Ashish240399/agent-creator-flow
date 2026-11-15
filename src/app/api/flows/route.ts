import { createFlow, flowInputSchema, listFlows } from "@/lib/server/flows";
import { errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    return Response.json({ flows: await listFlows(session.workspaceId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    const input = flowInputSchema.parse(await request.json());
    return Response.json({ flow: await createFlow(session.workspaceId, input) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
