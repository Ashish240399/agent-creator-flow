import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { deleteSsoConnection, getSsoConnection, saveSsoConnection } from "@/lib/server/sso";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const session = await requireSession("members:manage");
    return Response.json({ connection: await getSsoConnection(session), redirectUri: `${new URL(request.url).origin}/api/auth/sso/callback` });
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: Request) {
  try {
    const session = await requireSession("sso:manage");
    return Response.json({ connection: await saveSsoConnection(session, await request.json().catch(() => ({}))) });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE() {
  try {
    const session = await requireSession("sso:manage");
    await deleteSsoConnection(session);
    return Response.json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
