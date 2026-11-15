import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { createInvite, listInvites } from "@/lib/server/team";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireSession("members:manage");
    return Response.json({ invites: await listInvites(session) });
  } catch (error) { return errorResponse(error); }
}

/** Creates an invite link for an email and role. The link is returned once; copy it and send it yourself. */
export async function POST(request: Request) {
  try {
    const session = await requireSession("members:manage");
    const body = await request.json().catch(() => ({}));
    const { invite, token } = await createInvite(session, { email: body?.email, role: body?.role });
    return Response.json({ invite, link: `${new URL(request.url).origin}/invite/${token}` }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}
