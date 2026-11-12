import { listStoreDocuments, processLoader } from "@/lib/server/document-stores";
import { readLoaderRequest } from "@/lib/server/loader-requests";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ documents: await listStoreDocuments(session.workspaceId, (await params).storeId) });
  } catch (error) { return errorResponse(error); }
}

/** Adds a loader (file, web page or text), splits it, and upserts its chunks. */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const { input, options } = await readLoaderRequest(request);
    const result = await processLoader(session.workspaceId, (await params).storeId, input, options);
    return Response.json(result, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
