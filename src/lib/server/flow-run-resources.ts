import "server-only";

import { calculateExpression } from "@/lib/agentflow/calculator";
import { canonicalNodeKind, nodeConfig } from "@/lib/agentflow/nodes";
import { BUILT_IN_TOOL_IDS, mcpActionName } from "@/lib/agentflow/tool-names";
import type { FlowDefinition } from "@/lib/agentflow/types";
import type { AgentToolAction } from "@/lib/agentflow/engine";
import { AppError } from "@/lib/server/errors";
import { limitedResponseText, safeRemoteFetch } from "@/lib/server/safe-outbound";
import { resolveCredentialSecrets, resolveWorkspaceVariables } from "@/lib/server/workspace-resources";
import { callWorkspaceTool, codeVariableNames, customToolSchema, discoverMcpActions, getWorkspaceTool } from "@/lib/server/workspace-tools";

/** Resolves only resources referenced by this flow, with workspace checks at every lookup. */
export async function prepareFlowRunResources(workspaceId: string, flowData: FlowDefinition) {
  const credentialIds = new Set<string>();
  const variableNames = new Set<string>();
  const toolIds = new Set<string>();
  for (const node of flowData.nodes) {
    const kind = canonicalNodeKind(node);
    const config = nodeConfig(node);
    if (kind === "agent" || kind === "llm" || kind === "conditionAgent" || kind === "http") {
      if (typeof config.credentialId === "string" && config.credentialId) credentialIds.add(config.credentialId);
    }
    if (kind === "agent" && Array.isArray(config.toolIds)) {
      for (const id of config.toolIds) if (typeof id === "string" && id) toolIds.add(id);
    }
    if (kind === "tool" && typeof config.toolId === "string" && config.toolId) toolIds.add(config.toolId);
    for (const match of JSON.stringify(config).matchAll(/\{\{\s*\$vars\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g)) variableNames.add(match[1]);
    // Custom Function code reads $vars.NAME directly.
    if (kind === "customFunction" && typeof config.code === "string") for (const name of codeVariableNames(config.code)) variableNames.add(name);
  }
  const tools = await Promise.all([...toolIds].filter((id) => !BUILT_IN_TOOL_IDS.has(id)).map((id) => getWorkspaceTool(workspaceId, id)));
  if (toolIds.has("__brave_search")) variableNames.add("BRAVE_API_KEY");
  for (const tool of tools) {
    if (tool.kind === "javascript") for (const name of codeVariableNames(tool.code)) variableNames.add(name);
    for (const token of Object.values(tool.headers)) {
      const match = /^\{\{\s*\$vars\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}$/.exec(token);
      if (match) variableNames.add(match[1]);
    }
  }
  const [credentials, vars] = await Promise.all([
    resolveCredentialSecrets(workspaceId, credentialIds),
    resolveWorkspaceVariables(workspaceId, variableNames),
  ]);
  const toolActions: Record<string, AgentToolAction[]> = {};
  if (toolIds.has("__calculator")) toolActions.__calculator = [{
    name: "calculator", description: "Calculate an arithmetic expression with +, -, *, /, and parentheses.",
    parameters: { type: "object", properties: { expression: { type: "string", description: "Arithmetic expression" } }, required: ["expression"], additionalProperties: false },
    invoke: async (args) => {
      if (typeof args.expression !== "string") throw new AppError("Calculator expression must be text", 400);
      try { return calculateExpression(args.expression); } catch (error) { throw new AppError(error instanceof Error ? error.message : "Invalid calculation", 400); }
    },
  }];
  if (toolIds.has("__brave_search")) toolActions.__brave_search = [{
    name: "web_search", description: "Search the public web for current information.",
    parameters: { type: "object", properties: { query: { type: "string", description: "Search terms" } }, required: ["query"], additionalProperties: false },
    invoke: async (args) => {
      if (typeof args.query !== "string" || !args.query.trim() || args.query.length > 500) throw new AppError("Search query must be 1 to 500 characters", 400);
      const apiKey = vars.BRAVE_API_KEY;
      if (!apiKey) throw new AppError("Create a BRAVE_API_KEY workspace variable to use web search", 503);
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q", args.query);
      url.searchParams.set("count", "5");
      const response = await safeRemoteFetch(url, { headers: { "X-Subscription-Token": apiKey, Accept: "application/json" } });
      const text = await limitedResponseText(response);
      if (!response.ok) throw new AppError(`Web search returned HTTP ${response.status}`, 502);
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { throw new AppError("Web search returned invalid JSON", 502); }
      const results = typeof parsed === "object" && parsed !== null && "web" in parsed && typeof parsed.web === "object" && parsed.web !== null && "results" in parsed.web && Array.isArray(parsed.web.results)
        ? parsed.web.results.slice(0, 5).map((item: unknown) => {
          const record = typeof item === "object" && item !== null ? item as Record<string, unknown> : {};
          return { title: String(record.title ?? "").slice(0, 200), url: String(record.url ?? "").slice(0, 500), description: String(record.description ?? "").slice(0, 1000) };
        }) : [];
      return JSON.stringify(results);
    },
  }];
  if (toolIds.has("__current_datetime")) toolActions.__current_datetime = [{
    name: "current_date_time", description: "Get the current server date and time in ISO 8601 format (UTC).",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    invoke: async () => new Date().toISOString(),
  }];
  for (const method of ["GET", "POST", "PUT", "DELETE"] as const) {
    const id = `__requests_${method.toLowerCase()}`;
    if (!toolIds.has(id)) continue;
    const withBody = method === "POST" || method === "PUT";
    toolActions[id] = [{
      name: `requests_${method.toLowerCase()}`,
      description: `Send an HTTP ${method} request to an allowed public HTTPS URL and return the response body.${withBody ? " The body is sent as JSON." : ""}`,
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Full HTTPS URL" }, ...(withBody ? { body: { type: "string", description: "JSON request body" } } : {}) },
        required: ["url"],
        additionalProperties: false,
      },
      invoke: async (args) => {
        if (typeof args.url !== "string") throw new AppError("Request URL must be text", 400);
        const body = withBody && typeof args.body === "string" ? args.body : undefined;
        if (body !== undefined) { try { JSON.parse(body); } catch { throw new AppError("Request body must be JSON", 400); } }
        const response = await safeRemoteFetch(args.url, { method, ...(body !== undefined ? { body, headers: { "Content-Type": "application/json" } } : {}) });
        const text = await limitedResponseText(response);
        if (!response.ok) throw new AppError(`Request returned HTTP ${response.status}`, 502);
        return text;
      },
    }];
  }
  for (const tool of tools) {
    if (tool.kind === "customHttp" || tool.kind === "javascript") {
      toolActions[tool.id] = [{ name: tool.name, description: tool.description, parameters: customToolSchema(tool), invoke: (args) => callWorkspaceTool(tool, undefined, args, vars) }];
    } else {
      const discovered = await discoverMcpActions(tool, vars);
      const enabled = discovered.filter((action) => tool.selectedTools.includes(action.name));
      const missing = tool.selectedTools.filter((name) => !discovered.some((action) => action.name === name));
      if (missing.length) throw new AppError(`MCP server ${tool.name} no longer lists ${missing.join(", ")}. Open Tools, discover actions again and update the selection.`, 400);
      toolActions[tool.id] = enabled.map((action) => ({
        name: mcpActionName(tool.name, action.name),
        description: action.description || `${tool.name}: ${action.name}`,
        parameters: action.inputSchema,
        invoke: (args) => callWorkspaceTool(tool, action.name, args, vars),
      }));
    }
  }
  return { credentials, vars, toolActions };
}
