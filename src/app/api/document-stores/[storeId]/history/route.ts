import { z } from "zod";
import { deleteUpsertHistory, listUpsertHistory } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string }> };

function date(value: string | null): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export async function GET(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const url = new URL(request.url);
    return Response.json({ history: await listUpsertHistory(session.workspaceId, (await params).storeId, date(url.searchParams.get("from")), date(url.searchParams.get("to"))) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { ids } = z.object({ ids: z.array(z.string().max(80)).min(1).max(200) }).parse(await request.json());
    return Response.json({ deleted: await deleteUpsertHistory(session.workspaceId, (await params).storeId, ids) });
  } catch (error) { return errorResponse(error); }
}
