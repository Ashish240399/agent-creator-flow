import { getSession } from "@/lib/server/session";
import { errorResponse } from "@/lib/server/errors";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return Response.json({ user: null }, { status: 401 });
    return Response.json({ user: { email: session.email } });
  } catch (error) {
    return errorResponse(error);
  }
}
