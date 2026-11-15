import { FlowImportError, MAX_FLOW_IMPORT_BYTES, parseFlowImport } from "@/lib/agentflow/flow-transfer";
import { createFlow } from "@/lib/server/flows";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";

export const runtime = "nodejs";

/**
 * Creates a flow from an exported JSON file (sent as the raw request body).
 * The file is untrusted: size-capped, schema-checked and stripped of credential references.
 */
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return Response.json({ error: "Authentication required" }, { status: 401 });
    requirePermission(session, "flows:write");
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_FLOW_IMPORT_BYTES) return errorJson(413, "The file is larger than 2 MB");
    const text = await readTextWithLimit(request, MAX_FLOW_IMPORT_BYTES);
    if (text === null) return errorJson(413, "The file is larger than 2 MB");
    const fallbackName = new URL(request.url).searchParams.get("name")?.replace(/\.json$/i, "") || "Imported flow";
    let input;
    try {
      input = parseFlowImport(text, fallbackName);
    } catch (error) {
      if (error instanceof FlowImportError) return errorJson(error.status, error.message);
      throw error;
    }
    return Response.json({ flow: await createFlow(session.workspaceId, input) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Reads the body as text, stopping once it passes `limit` bytes (a chunked body has no Content-Length). */
async function readTextWithLimit(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
