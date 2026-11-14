/** Stable model-compatible name for an MCP action; the suffix prevents truncation collisions. */
export function mcpActionName(toolName: string, actionName: string): string {
  let hash = 2166136261;
  for (const character of `${toolName}/${actionName}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const safeAction = actionName.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 30);
  return `${toolName.slice(0, 24)}_${safeAction}_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** Built-in tools available on every Agent and Tool node. The id is what flows store. */
export const BUILT_IN_TOOLS: { id: string; action: string; label: string; detail: string }[] = [
  { id: "__calculator", action: "calculator", label: "Calculator", detail: "Built in" },
  { id: "__current_datetime", action: "current_date_time", label: "Current date and time", detail: "Built in" },
  { id: "__brave_search", action: "web_search", label: "Web search", detail: "Brave API" },
  { id: "__requests_get", action: "requests_get", label: "Request GET", detail: "Allowed hosts" },
  { id: "__requests_post", action: "requests_post", label: "Request POST", detail: "Allowed hosts" },
  { id: "__requests_put", action: "requests_put", label: "Request PUT", detail: "Allowed hosts" },
  { id: "__requests_delete", action: "requests_delete", label: "Request DELETE", detail: "Allowed hosts" },
];

export const BUILT_IN_TOOL_IDS = new Set(BUILT_IN_TOOLS.map((tool) => tool.id));

/** The tool name a flow gets when served as an MCP server, for example "ask_order_support". */
export function flowToolName(flowName: string): string {
  const slug = flowName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 56);
  return `ask_${slug || "agent"}`;
}
