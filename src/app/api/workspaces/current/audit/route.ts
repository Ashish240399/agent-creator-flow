import { listAudit } from "@/lib/server/audit";
import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The workspace's audit log, newest first. `before` (ISO date) pages back; `action` filters. Admins and the owner. */
export async function GET(request: Request) {
  try {
    const session = await requireSession("audit:read");
    const params = new URL(request.url).searchParams;
    const before = params.get("before") ? new Date(String(params.get("before"))) : undefined;
    return Response.json(await listAudit(session.workspaceId, { before: before && !Number.isNaN(before.getTime()) ? before : undefined, action: params.get("action") ?? undefined }));
  } catch (error) { return errorResponse(error); }
}
