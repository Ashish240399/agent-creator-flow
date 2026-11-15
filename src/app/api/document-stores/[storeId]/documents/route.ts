import { after } from "next/server";
import { listStoreDocuments, processLoaderInBackground } from "@/lib/server/document-stores";
import { readLoaderRequest } from "@/lib/server/loader-requests";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };

/** Work after the response; on Vercel the function stays up for it, within maxDuration. */
const background = (task: () => Promise<void>) => after(task);

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ documents: await listStoreDocuments(session.workspaceId, (await params).storeId) });
  } catch (error) { return errorResponse(error); }
}

/** Adds a loader (file, web page or text) and splits it; its chunks are embedded and saved in the background. Poll GET. */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { input, options } = await readLoaderRequest(request);
    const result = await processLoaderInBackground(background, session.workspaceId, (await params).storeId, input, options);
    return Response.json(result, { status: 202 });
  } catch (error) { return errorResponse(error); }
}
