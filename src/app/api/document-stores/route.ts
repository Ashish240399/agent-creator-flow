import { createDocumentStore, listDocumentStores, storeInputSchema } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ stores: await listDocumentStores(session.workspaceId) });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const input = storeInputSchema.parse(await request.json());
    return Response.json({ store: await createDocumentStore(session.workspaceId, input) }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
