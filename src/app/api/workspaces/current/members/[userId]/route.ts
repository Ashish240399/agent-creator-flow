import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { changeMemberRole, removeMember } from "@/lib/server/team";

export const runtime = "nodejs";
type Context = { params: Promise<{ userId: string }> };

/** Changes a member's role. */
export async function PATCH(request: Request, { params }: Context) {
  try {
    const session = await requireSession("members:manage");
    const body = await request.json().catch(() => ({}));
    await changeMemberRole(session, (await params).userId, body?.role);
    return Response.json({ ok: true });
  } catch (error) { return errorResponse(error); }
}

/** Removes a member; anyone but the owner may also remove themselves (leave). Checked in removeMember. */
export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await requireSession("workspace:read");
    await removeMember(session, (await params).userId);
    return Response.json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
