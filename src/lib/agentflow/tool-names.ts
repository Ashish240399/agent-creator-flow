/** Stable model-compatible name for an MCP action; the suffix prevents truncation collisions. */
export function mcpActionName(toolName: string, actionName: string): string {
  let hash = 2166136261;
  for (const character of `${toolName}/${actionName}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const safeAction = actionName.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 30);
  return `${toolName.slice(0, 24)}_${safeAction}_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
