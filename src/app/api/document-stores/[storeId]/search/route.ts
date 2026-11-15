import { z } from "zod";
import { retrieveStoreChunks } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string }> };
const schema = z.object({ query: z.string().trim().min(1).max(2000), topK: z.number().int().min(1).max(10).default(5), metadataFilter: z.record(z.string().max(60), z.union([z.string(), z.number(), z.boolean()])).optional() });

export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:run");
    const input = schema.parse(await request.json());
    return Response.json({ chunks: await retrieveStoreChunks(session.workspaceId, [(await params).storeId], input.query, input.topK, input.metadataFilter) });
  } catch (error) { return errorResponse(error); }
}
