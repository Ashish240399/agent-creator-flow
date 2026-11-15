import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { revokeInvite } from "@/lib/server/team";

export const runtime = "nodejs";
type Context = { params: Promise<{ inviteId: string }> };

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const session = await requireSession("members:manage");
    await revokeInvite(session, (await params).inviteId);
    return Response.json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
