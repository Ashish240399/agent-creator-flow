import { z } from "zod";
import { retrieveStoreChunks } from "@/lib/server/document-stores";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession } from "@/lib/server/session";

export const runtime = "nodejs";
type Context = { params: Promise<{ storeId: string }> };
const schema = z.object({ query: z.string().trim().min(1).max(2000), topK: z.number().int().min(1).max(10).default(5) });

export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession();
    if (!session) return errorJson(401, "Authentication required");
    const input = schema.parse(await request.json());
    return Response.json({ chunks: await retrieveStoreChunks(session.workspaceId, [(await params).storeId], input.query, input.topK) });
  } catch (error) { return errorResponse(error); }
}
