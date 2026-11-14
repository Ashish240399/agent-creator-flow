import { errorJson, errorResponse } from "@/lib/server/errors";
import { getExecution } from "@/lib/server/executions";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ executionId: string }> };

/** Downloads one run, with every step, as JSON. What it needed to resume is never included. */
export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const execution = await getExecution(session.workspaceId, (await params).executionId);
    const name = `execution-${execution.id.slice(0, 8)}.json`;
    return new Response(JSON.stringify({ format: "agent-creator-execution", version: 1, exportedAt: new Date().toISOString(), execution }, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
    });
  } catch (error) { return errorResponse(error); }
}
