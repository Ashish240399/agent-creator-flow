import { z } from "zod";
import { callWorkspaceTool, codeVariableNames, getWorkspaceTool } from "@/lib/server/workspace-tools";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { getSession, requirePermission } from "@/lib/server/session";
import { resolveWorkspaceVariables } from "@/lib/server/workspace-resources";

export const runtime = "nodejs";
type Context = { params: Promise<{ toolId: string }> };
const schema = z.object({ actionName: z.string().max(120).optional(), arguments: z.record(z.string(), z.unknown()).default({}) });

export async function POST(request: Request, { params }: Context) {
  try {
    const session = await getSession(); if (!session) return errorJson(401, "Authentication required");
    requirePermission(session, "flows:run");
    const input = schema.parse(await request.json());
    const tool = await getWorkspaceTool(session.workspaceId, (await params).toolId);
    const names = new Set<string>();
    if (tool.kind === "javascript") for (const name of codeVariableNames(tool.code)) names.add(name);
    for (const token of Object.values(tool.headers)) { const match = /^\{\{\s*\$vars\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}$/.exec(token); if (match) names.add(match[1]); }
    const vars = await resolveWorkspaceVariables(session.workspaceId, names);
    return Response.json({ output: await callWorkspaceTool(tool, input.actionName, input.arguments, vars) });
  } catch (error) { return errorResponse(error); }
}
