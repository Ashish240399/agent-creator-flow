import "server-only";

import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { z } from "zod";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { runSandboxedCode } from "@/lib/server/sandbox";
import { limitedResponseText, remoteUrl, safeRemoteFetch } from "@/lib/server/safe-outbound";
import { resolveWorkspaceVariables } from "@/lib/server/workspace-resources";

const propertySchema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).max(60),
  type: z.enum(["string", "number", "boolean", "date"]),
  description: z.string().max(500).default(""),
  required: z.boolean().default(false),
});
const headerSchema = z.record(z.string().regex(/^[A-Za-z0-9-]+$/), z.string().max(2000)).default({});
const baseSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/).max(60),
  description: z.string().trim().min(1).max(2000),
  iconUrl: z.string().url().max(500).refine((value) => value.startsWith("https://"), "Icon URL must use HTTPS").optional().or(z.literal("").transform(() => undefined)),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal("").transform(() => undefined)),
});
export const toolInputSchema = z.discriminatedUnion("kind", [
  baseSchema.extend({ kind: z.literal("customHttp"), endpoint: z.string().url().max(2000), method: z.enum(["GET", "POST"]).default("POST"), headers: headerSchema, properties: z.array(propertySchema).max(20) }),
  baseSchema.extend({ kind: z.literal("mcp"), endpoint: z.string().url().max(2000), transport: z.enum(["streamableHttp", "sse"]).default("streamableHttp"), headers: headerSchema, selectedTools: z.array(z.string().min(1).max(120)).max(30).default([]) }),
  // Runs in the QuickJS sandbox: no network, file or Node access. Inputs arrive as $args, variables as $vars.
  baseSchema.extend({ kind: z.literal("javascript"), code: z.string().min(1).max(50_000), properties: z.array(propertySchema).max(20), headers: z.record(z.string(), z.string()).optional().transform((): Record<string, string> => ({})) }),
]);
export type ToolInput = z.infer<typeof toolInputSchema>;
export type WorkspaceTool = ToolInput & { id: string; workspaceId: string; createdAt: Date; updatedAt: Date };
export type AvailableAction = { name: string; description: string; inputSchema: Record<string, unknown> };

let indexPromise: Promise<void> | undefined;
async function collection() {
  const tools = (await getDatabase()).collection<WorkspaceTool>("workspace_tools");
  indexPromise ??= Promise.all([
    tools.createIndex({ workspaceId: 1, id: 1 }, { unique: true }),
    tools.createIndex({ workspaceId: 1, name: 1 }, { unique: true }),
  ]).then(() => undefined).catch((error) => { indexPromise = undefined; throw error; });
  await indexPromise;
  return tools;
}

function validateToolInput(input: ToolInput) {
  if (input.kind !== "javascript") remoteUrl(input.endpoint);
  if (input.kind === "customHttp" || input.kind === "javascript") {
    const names = input.properties.map((property) => property.name);
    if (names.length !== new Set(names).size) throw new AppError("Tool input names must be unique", 400);
  }
  for (const [name, value] of Object.entries(input.headers)) {
    if (["host", "content-length", "connection", "cookie", "proxy-authorization"].includes(name.toLowerCase())) throw new AppError(`Header ${name} is not allowed`, 400);
    if (value && !/^\{\{\s*\$vars\.[A-Za-z][A-Za-z0-9_]*\s*\}\}$/.test(value)) {
      throw new AppError(`Header ${name} must reference a workspace variable`, 400);
    }
  }
}

/** Header variable names a tool uses, such as API_AUTH in {{ $vars.API_AUTH }}. */
export function toolHeaderVariables(tool: Pick<WorkspaceTool, "headers">): Set<string> {
  const names = new Set<string>();
  for (const token of Object.values(tool.headers)) {
    const match = /^\{\{\s*\$vars\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}$/.exec(token);
    if (match) names.add(match[1]);
  }
  return names;
}

/** Selected MCP actions must be ones the server currently lists; otherwise every flow using the tool would fail. */
async function checkSelectedActions(workspaceId: string, input: ToolInput) {
  if (input.kind !== "mcp" || !input.selectedTools.length) return;
  const draft = { ...input, id: "draft", workspaceId, createdAt: new Date(), updatedAt: new Date() } as WorkspaceTool;
  let available: AvailableAction[];
  try {
    available = await discoverMcpActions(draft, await resolveWorkspaceVariables(workspaceId, toolHeaderVariables(input)));
  } catch (error) {
    const reason = error instanceof AppError ? error.message : "the server could not be reached";
    throw new AppError(`Could not check the selected actions against the MCP server: ${reason}. Save with no actions selected, or try again when the server is reachable.`, 502);
  }
  const names = new Set(available.map((action) => action.name));
  const unknown = input.selectedTools.filter((name) => !names.has(name));
  if (unknown.length) {
    throw new AppError(`The MCP server does not list ${unknown.join(", ")}. Discover actions again and choose from: ${[...names].slice(0, 20).join(", ") || "none"}`, 400);
  }
}

function duplicate(error: unknown): boolean { return typeof error === "object" && error !== null && "code" in error && error.code === 11000; }

export async function listWorkspaceTools(workspaceId: string): Promise<WorkspaceTool[]> {
  return (await collection()).find({ workspaceId }).sort({ updatedAt: -1 }).toArray();
}

export async function getWorkspaceTool(workspaceId: string, id: string): Promise<WorkspaceTool> {
  const record = await (await collection()).findOne({ workspaceId, id });
  if (!record) throw new AppError("Tool not found", 404);
  return record;
}

export async function createWorkspaceTool(workspaceId: string, input: ToolInput): Promise<WorkspaceTool> {
  validateToolInput(input);
  await checkSelectedActions(workspaceId, input);
  const now = new Date();
  const record: WorkspaceTool = { ...input, id: randomUUID(), workspaceId, createdAt: now, updatedAt: now };
  try { await (await collection()).insertOne(record); }
  catch (error) { if (duplicate(error)) throw new AppError("A tool with this name already exists", 409); throw error; }
  return record;
}

export async function updateWorkspaceTool(workspaceId: string, id: string, input: ToolInput): Promise<WorkspaceTool> {
  validateToolInput(input);
  await checkSelectedActions(workspaceId, input);
  let result: WorkspaceTool | null;
  try { result = await (await collection()).findOneAndUpdate({ workspaceId, id }, { $set: { ...input, updatedAt: new Date() } }, { returnDocument: "after" }); }
  catch (error) { if (duplicate(error)) throw new AppError("A tool with this name already exists", 409); throw error; }
  if (!result) throw new AppError("Tool not found", 404);
  return result;
}

export async function deleteWorkspaceTool(workspaceId: string, id: string): Promise<void> {
  const db = await getDatabase();
  await getWorkspaceTool(workspaceId, id);
  const used = await db.collection("flows").findOne({ workspaceId, $or: [
    { "flowData.nodes.data.config.toolId": id }, { "flowData.nodes.data.config.toolIds": id },
  ] });
  if (used) throw new AppError("Tool is in use by a flow", 409);
  await (await collection()).deleteOne({ workspaceId, id });
}

function resolvedHeaders(tool: WorkspaceTool, vars: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, token] of Object.entries(tool.headers)) {
    const match = /^\{\{\s*\$vars\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}$/.exec(token);
    if (!match || !Object.hasOwn(vars, match[1])) throw new AppError(`Tool header variable ${name} is unavailable`, 400);
    headers[name] = vars[match[1]];
  }
  return headers;
}

async function withMcpClient<T>(tool: WorkspaceTool, vars: Record<string, string>, callback: (client: Client) => Promise<T>): Promise<T> {
  if (tool.kind !== "mcp") throw new AppError("This is not an MCP server", 400);
  const headers = resolvedHeaders(tool, vars);
  const transport = tool.transport === "sse"
    ? new SSEClientTransport(remoteUrl(tool.endpoint), {
      requestInit: { headers },
      eventSourceInit: { fetch: (url, init) => safeRemoteFetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers).entries()), ...headers } }) },
      fetch: safeRemoteFetch,
      redirectPolicy: "same-origin",
    })
    : new StreamableHTTPClientTransport(remoteUrl(tool.endpoint), {
      requestInit: { headers }, fetch: safeRemoteFetch, redirectPolicy: "same-origin",
    });
  const client = new Client({ name: "agent-creator-flow", version: "0.1.0" });
  try {
    await client.connect(transport, { signal: AbortSignal.timeout(15_000) });
    return await callback(client);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("Remote MCP server is unavailable or rejected the request", 502);
  } finally { await client.close().catch(() => undefined); }
}

export async function discoverMcpActions(tool: WorkspaceTool, vars: Record<string, string>): Promise<AvailableAction[]> {
  if (tool.kind !== "mcp") throw new AppError("This is not an MCP server", 400);
  return withMcpClient(tool, vars, async (client) => {
    const result = await client.listTools(undefined, { signal: AbortSignal.timeout(15_000) });
    return result.tools.slice(0, 100).map((action) => ({ name: action.name, description: action.description ?? "", inputSchema: action.inputSchema as Record<string, unknown> }));
  });
}

/** `$vars.NAME` references in JavaScript tool code, resolved before the code runs. */
export function codeVariableNames(code: string): Set<string> {
  return new Set([...code.matchAll(/\$vars\.([A-Za-z][A-Za-z0-9_]*)/g)].map((match) => match[1]));
}

export function customToolSchema(tool: WorkspaceTool): Record<string, unknown> {
  if (tool.kind !== "customHttp" && tool.kind !== "javascript") throw new AppError("This tool has no input table", 400);
  return {
    type: "object",
    properties: Object.fromEntries(tool.properties.map((property) => [property.name, { type: property.type === "date" ? "string" : property.type, description: property.description, ...(property.type === "date" ? { format: "date" } : {}) }])),
    required: tool.properties.filter((property) => property.required).map((property) => property.name),
    additionalProperties: false,
  };
}

function validatedArguments(tool: WorkspaceTool, args: Record<string, unknown>): Record<string, unknown> {
  if (tool.kind !== "customHttp" && tool.kind !== "javascript") return args;
  const result: Record<string, unknown> = {};
  for (const property of tool.properties) {
    const value = args[property.name];
    if (value === undefined || value === null) {
      if (property.required) throw new AppError(`Missing tool input ${property.name}`, 400);
      continue;
    }
    const valid = property.type === "date"
      ? typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
      : typeof value === property.type;
    if (!valid) throw new AppError(`Invalid tool input ${property.name}`, 400);
    result[property.name] = value;
  }
  return result;
}

export async function callWorkspaceTool(tool: WorkspaceTool, actionName: string | undefined, args: Record<string, unknown>, vars: Record<string, string>): Promise<string> {
  if (tool.kind === "javascript") {
    const input = validatedArguments(tool, args);
    const allowed = codeVariableNames(tool.code);
    const exposed = Object.fromEntries(Object.entries(vars).filter(([name]) => allowed.has(name)));
    return (await runSandboxedCode(tool.code, { $args: input, $vars: exposed })).output;
  }
  if (tool.kind === "customHttp") {
    const input = validatedArguments(tool, args);
    const url = remoteUrl(tool.endpoint);
    const headers = resolvedHeaders(tool, vars);
    if (tool.method === "GET") for (const [key, value] of Object.entries(input)) url.searchParams.set(key, String(value));
    const response = await safeRemoteFetch(url, { method: tool.method, headers: tool.method === "POST" ? { ...headers, "Content-Type": "application/json" } : headers, ...(tool.method === "POST" ? { body: JSON.stringify(input) } : {}) });
    const body = await limitedResponseText(response);
    if (!response.ok) throw new AppError(`Custom tool returned HTTP ${response.status}`, 502);
    return body;
  }
  if (!actionName || !tool.selectedTools.includes(actionName)) throw new AppError("MCP action is not enabled for this tool", 403);
  return withMcpClient(tool, vars, async (client) => {
    const result = await client.callTool({ name: actionName, arguments: args }, undefined, { signal: AbortSignal.timeout(30_000) });
    if (result.isError) throw new AppError("MCP tool returned an error", 502);
    return JSON.stringify(result.content).slice(0, 65_536);
  });
}
