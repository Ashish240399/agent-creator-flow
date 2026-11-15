// Empties the demo workspace through the app's own API, so each rehearsal starts the same way.
import { api } from "./login.mjs";

const list = (body, key) => (Array.isArray(body) ? body : body?.[key] ?? []);

export async function resetWorkspace(page, homeName = "Priya Sharma's workspace") {
  // Delete workspaces other than the home one.
  let { body } = await api(page, "/api/workspaces");
  for (const workspace of body.workspaces.filter((item) => item.name !== homeName && item.role === "owner")) {
    await api(page, "/api/workspaces/switch", { method: "POST", body: JSON.stringify({ workspaceId: workspace.id }) });
    await api(page, "/api/workspaces/current", { method: "DELETE", body: JSON.stringify({ confirm: workspace.name }) });
  }
  ({ body } = await api(page, "/api/workspaces"));
  const home = body.workspaces.find((item) => item.name === homeName) ?? body.workspaces[0];
  await api(page, "/api/workspaces/switch", { method: "POST", body: JSON.stringify({ workspaceId: home.id }) });

  const sweep = async (url, key, idKey = "id", base = url) => {
    const { body: data } = await api(page, url);
    for (const item of list(data, key)) await api(page, `${base}/${item[idKey]}`, { method: "DELETE" });
  };
  await sweep("/api/evaluations/runs", "runs");
  await sweep("/api/evaluations/datasets", "datasets");
  await sweep("/api/flows", "flows");
  const { body: templates } = await api(page, "/api/templates");
  for (const item of list(templates, "custom").concat(list(templates, "templates").filter((t) => t.custom || t.workspaceId))) await api(page, `/api/templates/${item.id}`, { method: "DELETE" });
  await sweep("/api/tools", "tools");
  await sweep("/api/variables", "variables");
  await sweep("/api/apikeys", "keys");
  await sweep("/api/credentials", "credentials");
  await sweep("/api/document-stores", "stores");
  await sweep("/api/workspaces/current/invites", "invites");
  const { body: executions } = await api(page, "/api/executions?limit=100");
  const ids = list(executions, "executions").map((item) => item.id);
  if (ids.length) await api(page, "/api/executions", { method: "DELETE", body: JSON.stringify({ ids }) });
  return home;
}
