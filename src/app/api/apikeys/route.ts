import { apiKeyInputSchema, createApiKey, listApiKeys } from "@/lib/server/api-keys";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { recordAudit } from "@/lib/server/audit";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    return Response.json({ keys: await listApiKeys(session.workspaceId) });
  } catch (error) { return errorResponse(error); }
}

/** Returns the full key once, in `secret`. It cannot be retrieved again. */
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "apikeys:manage");
    const input = apiKeyInputSchema.parse(await request.json());
    const created = await createApiKey(session.workspaceId, input);
    await recordAudit(session, "apikey.create", input.name);
    return Response.json(created, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
