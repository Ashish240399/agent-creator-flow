import { after } from "next/server";
import { deleteStoreDocument, processLoaderInBackground } from "@/lib/server/document-stores";
import { readLoaderRequest } from "@/lib/server/loader-requests";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string; documentId: string }> };

/** Work after the response; on Vercel the function stays up for it, within maxDuration. */
const background = (task: () => Promise<void>) => after(task);

/** Re-processes a loader with new settings, and optionally a new source, in the background. Unchanged chunks are skipped. */
export async function PUT(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { storeId, documentId } = await params;
    const { input, options } = await readLoaderRequest(request);
    return Response.json(await processLoaderInBackground(background, session.workspaceId, storeId, input, options, documentId), { status: 202 });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { storeId, documentId } = await params;
    await deleteStoreDocument(session.workspaceId, storeId, documentId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
