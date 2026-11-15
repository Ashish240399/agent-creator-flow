import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { listMembers } from "@/lib/server/team";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireSession();
    return Response.json({ members: await listMembers(session) });
  } catch (error) { return errorResponse(error); }
}
