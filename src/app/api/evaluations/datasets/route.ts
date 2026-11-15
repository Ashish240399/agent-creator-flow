import { createDataset, listDatasets } from "@/lib/server/evaluations";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ datasets: await listDatasets(session.workspaceId) });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:write");
    return Response.json({ dataset: await createDataset(session.workspaceId, await request.json()) }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
