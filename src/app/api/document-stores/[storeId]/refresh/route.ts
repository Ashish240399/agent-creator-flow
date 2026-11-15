import { after } from "next/server";
import { startRefresh } from "@/lib/server/document-stores";
import { runJobs } from "@/lib/server/job-handlers";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };

export async function POST(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    // Every loader is re-run in the background; the page polls the loaders' status.
    const result = await startRefresh(session.workspaceId, (await params).storeId);
    after(async () => { await runJobs({ budgetMs: 240_000 }); });
    return Response.json(result, { status: 202 });
  } catch (error) { return errorResponse(error); }
}
