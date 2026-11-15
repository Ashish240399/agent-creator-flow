import { previewChunks } from "@/lib/server/document-stores";
import { AppError } from "@/lib/server/errors";
import { readLoaderRequest } from "@/lib/server/loader-requests";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ storeId: string }> };

/** Splits a source with the given settings and returns the first chunks without saving anything. */
export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "resources:write");
    const { input, options, fields } = await readLoaderRequest(request);
    if (!input) throw new AppError("Choose a file, page or text to preview", 400);
    return Response.json(await previewChunks(session.workspaceId, (await params).storeId, input, options, Number(fields.limit ?? 20) || 20));
  } catch (error) { return errorResponse(error); }
}
