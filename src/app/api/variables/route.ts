import { createVariable, listVariables, variableCreateSchema } from "@/lib/server/workspace-resources";
import { errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    return Response.json({ variables: await listVariables(session.workspaceId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "resources:write");
    const input = variableCreateSchema.parse(await request.json());
    return Response.json({ variable: await createVariable(session.workspaceId, input) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
