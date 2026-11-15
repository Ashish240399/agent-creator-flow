import { createDocumentStore, listDocumentStores, storageUsage, storeInputSchema } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const [stores, usage] = await Promise.all([listDocumentStores(session.workspaceId), storageUsage()]);
    return Response.json({ stores, usage });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const input = storeInputSchema.parse(await request.json());
    return Response.json({ store: await createDocumentStore(session.workspaceId, input) }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
