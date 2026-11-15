import { z } from "zod";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { deleteExecutions, executionFilterSchema, listExecutions } from "@/lib/server/executions";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lists the workspace's executions, newest first. Filters: flowId, state, sessionId, chatId, from, to, page, limit. */
export async function GET(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const params = Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([, value]) => value !== ""));
    const filters = executionFilterSchema.parse(params);
    return Response.json({ ...(await listExecutions(session.workspaceId, filters)), page: filters.page, limit: filters.limit });
  } catch (error) { return errorResponse(error); }
}

const bulkDeleteSchema = z.object({ ids: z.array(z.string().min(1).max(80)).min(1).max(500) });

/** Deletes several executions at once. */
export async function DELETE(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    const { ids } = bulkDeleteSchema.parse(await request.json());
    return Response.json({ deleted: await deleteExecutions(session.workspaceId, ids) });
  } catch (error) { return errorResponse(error); }
}
