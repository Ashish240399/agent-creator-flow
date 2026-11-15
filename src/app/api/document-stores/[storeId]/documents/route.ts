import { after } from "next/server";
import { listStoreDocuments, processLoaderInBackground } from "@/lib/server/document-stores";
import { runJobs } from "@/lib/server/job-handlers";
import { readLoaderRequest } from "@/lib/server/loader-requests";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const documents = await listStoreDocuments(session.workspaceId, (await params).storeId);
    // While the page waits on processing, its polls keep a worker going, so jobs finish even without cron.
    if (documents.some((document) => document.status === "SYNCING")) after(async () => { await runJobs({ budgetMs: 240_000 }); });
    return Response.json({ documents });
  } catch (error) { return errorResponse(error); }
}

/** Adds a loader (file, web page or text) and splits it; its chunks are embedded and saved in the background. Poll GET. */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { input, options } = await readLoaderRequest(request);
    const result = await processLoaderInBackground(session.workspaceId, (await params).storeId, input, options);
    after(async () => { await runJobs({ budgetMs: 240_000 }); });
    return Response.json(result, { status: 202 });
  } catch (error) { return errorResponse(error); }
}
