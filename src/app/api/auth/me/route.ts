import { serverModelKeysAllowed } from "@/lib/server/model-keys";
import { getSession } from "@/lib/server/session";
import { errorResponse } from "@/lib/server/errors";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ user: null }, { status: 401 });
    // serverModelKeys tells the UI whether a "Server default" model key may be offered.
    return Response.json({ user: { email: session.email }, serverModelKeys: serverModelKeysAllowed() });
  } catch (error) {
    return errorResponse(error);
  }
}
