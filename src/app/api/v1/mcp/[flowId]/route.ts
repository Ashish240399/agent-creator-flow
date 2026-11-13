import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { clientIp, readFlowConfig } from "@/lib/agentflow/flow-config";
import { flowToolName } from "@/lib/agentflow/tool-names";
import { bearerToken, verifyFlowApiKey } from "@/lib/server/api-keys";
import { errorJson, errorResponse } from "@/lib/server/errors";
import { humanInputSchema, predictionRequestSchema, prepareFlowRun, safeErrorMessage } from "@/lib/server/flow-runner";
import { getFlowById } from "@/lib/server/flows";
import { hitRateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ flowId: string }> };

/**
 * Serves one flow as an MCP server over streamable HTTP (PRD 8.5). It is stateless: every request builds a
 * server with a single tool that runs the flow. Only the flow's own API key is accepted, so a flow without a
 * key cannot be used this way. Allowed domains do not apply, since MCP clients are not browsers.
 */
async function handle(request: Request, { params }: Context): Promise<Response> {
  try {
    const { flowId } = await params;
    const flow = await getFlowById(flowId);
    if (!flow) return errorJson(404, "Flow not found");
    const config = readFlowConfig(flow.config);
    if (!config.apiKeyId) return errorJson(403, "Assign an API key to this flow in its Configuration to use it as an MCP server");
    if (!await verifyFlowApiKey(flow.workspaceId, config.apiKeyId, bearerToken(request))) {
      return new Response(JSON.stringify({ statusCode: 401, success: false, message: "Missing or invalid API key" }), {
        status: 401,
        headers: { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" },
      });
    }

    const toolName = flowToolName(flow.name);
    const server = new McpServer({ name: `agent-creator-${toolName.slice(4)}`, version: "1.0.0" });
    server.registerTool(
      toolName,
      {
        title: flow.name,
        description: `Ask the "${flow.name}" agent. Send the user's message as question. Reuse chatId to continue a conversation. If the result says the run is waiting for approval, call again with the same chatId and humanInput.`,
        inputSchema: {
          question: z.string().max(20_000).optional().describe("The message for the agent"),
          chatId: z.string().max(160).optional().describe("Conversation ID returned by an earlier call"),
          sessionId: z.string().max(160).optional().describe("Memory session ID; defaults to chatId"),
          humanInput: humanInputSchema.optional().describe("Answer to a paused run: { type: 'proceed' | 'reject', feedback? }"),
        },
      },
      async (args) => {
        try {
          if (config.rateLimit.enabled) {
            const ip = clientIp(request.headers, Number(process.env.TRUSTED_PROXY_COUNT ?? 0) || 0);
            const { allowed } = await hitRateLimit(`prediction:${flow.id}:${ip}`, config.rateLimit.limit, config.rateLimit.windowSeconds);
            if (!allowed) return { isError: true, content: [{ type: "text" as const, text: config.rateLimit.message || "Too many requests. Please try again later." }] };
          }
          const input = predictionRequestSchema.parse({
            question: args.question,
            chatId: args.chatId,
            humanInput: args.humanInput,
            overrideConfig: args.sessionId ? { sessionId: args.sessionId } : undefined,
          });
          const access = { flow, config, workspaceId: flow.workspaceId, internal: false, corsHeaders: {} };
          const result = await (await prepareFlowRun(access, input, request.signal)).run();
          const sources = [...new Set(result.sourceDocuments.map((source) => source.name))];
          const lines = [result.text];
          if (sources.length) lines.push(`\nSources: ${sources.join(", ")}`);
          if (result.action) {
            lines.push(`\nThe run is paused and waiting for a decision (${result.action.buttons.map((button) => `${button.type}: ${button.label}`).join(", ")}). Call ${toolName} again with chatId "${result.chatId}" and humanInput { "type": "proceed" } or { "type": "reject", "feedback": "..." }.`);
          }
          return {
            content: [{ type: "text" as const, text: lines.join("\n") }],
            structuredContent: {
              text: result.text,
              chatId: result.chatId,
              sessionId: result.sessionId,
              executionId: result.executionId,
              sourceDocuments: result.sourceDocuments,
              usedTools: result.usedTools,
              ...(result.action ? { action: result.action } : {}),
            },
          };
        } catch (error) {
          return { isError: true, content: [{ type: "text" as const, text: safeErrorMessage(error) }] };
        }
      },
    );

    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
