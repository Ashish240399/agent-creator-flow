import { errorResponse } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { addSsoDomain, removeSsoDomain, verifySsoDomain } from "@/lib/server/sso";

export const runtime = "nodejs";

/** Adds a domain (`{ domain }`), or checks its DNS TXT record (`{ domain, verify: true }`). */
export async function POST(request: Request) {
  try {
    const session = await requireSession("sso:manage");
    const body = await request.json().catch(() => ({}));
    const connection = body?.verify === true ? await verifySsoDomain(session, body?.domain) : await addSsoDomain(session, body?.domain);
    return Response.json({ connection });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireSession("sso:manage");
    return Response.json({ connection: await removeSsoDomain(session, new URL(request.url).searchParams.get("domain")) });
  } catch (error) { return errorResponse(error); }
}
