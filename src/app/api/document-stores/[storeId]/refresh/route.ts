import { after } from "next/server";
import { startRefresh } from "@/lib/server/document-stores";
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
    return Response.json(await startRefresh(session.workspaceId, (await params).storeId, (task) => after(task)), { status: 202 });
  } catch (error) { return errorResponse(error); }
}
