import { refreshDocumentStore } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ storeId: string }> };

/** Re-runs every loader and re-upserts. Optional body: { items: [{ docId, splitter?, metadata? }] } overrides per loader. */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const body: unknown = await request.json().catch(() => ({}));
    const items = typeof body === "object" && body !== null && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : [];
    const overrides: Record<string, unknown> = {};
    for (const item of items) {
      if (typeof item !== "object" || item === null) continue;
      const { docId, ...rest } = item as Record<string, unknown>;
      if (typeof docId === "string") overrides[docId] = rest;
    }
    const result = await refreshDocumentStore(session.workspaceId, (await params).storeId, overrides);
    return Response.json({ numAdded: result.counts.added, numUpdated: result.counts.updated, numSkipped: result.counts.skipped, numDeleted: result.counts.deleted, failures: result.failures });
  } catch (error) { return errorResponse(error); }
}
