import { deleteDataset, getDataset, updateDataset } from "@/lib/server/evaluations";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ datasetId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ dataset: await getDataset(session.workspaceId, (await params).datasetId) });
  } catch (error) { return errorResponse(error); }
}

/** Replaces the name, description and rows. Rows sent with their ID keep it, so runs still line up. */
export async function PUT(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    return Response.json({ dataset: await updateDataset(session.workspaceId, (await params).datasetId, await request.json()) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    await deleteDataset(session.workspaceId, (await params).datasetId);
    return Response.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
