import { chapter, APP, api } from "./rec.mjs";

export const CH6 = {
  slug: "6-team",
  label: "Team and admin",
  title: "Teams, workspaces and your plan",
  subtitle: "Invite people with roles, run several workspaces, and keep the account secure",
  steps: [
    { title: "Team and workspaces", text: "The Team page lists your workspaces and the people in the current one, with their roles." },
    { title: "Invite a teammate", text: "Enter their email and a role, then create an invite link. Send it to them; it works once, for 7 days." },
    { title: "Roles", text: "Owner, admin, editor and viewer. Editors build and run; viewers can only look. Change a role any time." },
    { title: "Create another workspace", text: "Keep teams or clients apart. Each workspace has its own flows, keys, stores and members." },
    { title: "Switch workspaces", text: "The switcher at the top of the builder moves between every workspace you belong to." },
    { title: "Single sign-on", text: "On the Business plan, connect Google Workspace, Microsoft Entra ID, Okta or any OpenID Connect provider." },
    { title: "Activity log", text: "Admins see who changed members, roles, keys and settings, and when." },
    { title: "Your account's security", text: "Change your password, or sign out every other device at once." },
    { title: "Plan and usage", text: "See this month's messages, evaluation runs, seats, workspaces and flows against your plan." },
  ],
};

export async function runCh6(options = {}) {
  return chapter({ ...CH6, ...options }, async (d) => {
    const { page } = d;
    await page.goto(`${APP}/api/auth/me`);
    // Only the home workspace, and no open invites.
    let { body } = await api(page, "/api/workspaces");
    for (const workspace of body.workspaces.filter((item) => item.name !== "Priya Sharma's workspace" && item.role === "owner")) {
      await api(page, "/api/workspaces/switch", { method: "POST", body: JSON.stringify({ workspaceId: workspace.id }) });
      await api(page, "/api/workspaces/current", { method: "DELETE", body: JSON.stringify({ confirm: workspace.name }) });
    }
    ({ body } = await api(page, "/api/workspaces"));
    const home = body.workspaces.find((item) => item.name === "Priya Sharma's workspace");
    await api(page, "/api/workspaces/switch", { method: "POST", body: JSON.stringify({ workspaceId: home.id }) });
    const { body: invites } = await api(page, "/api/workspaces/current/invites");
    for (const invite of invites.invites ?? []) await api(page, `/api/workspaces/current/invites/${invite.id}`, { method: "DELETE" });
    await page.goto(`${APP}/`);
    const nav = page.locator(`nav[aria-label="Main navigation"]`);
    await nav.getByRole("button", { name: "Team" }).waitFor();
    await d.sleep(2000);
    await d.begin();

    await d.step(1000);
    await d.click(nav.getByRole("button", { name: "Team" }), { pause: 2500 });
    await d.shot("team", { mark: [page.locator("#workspaces-title"), page.locator("#members-title")] });

    await d.step(1000);
    const email = page.locator("#invite-email");
    await email.scrollIntoViewIfNeeded();
    await d.type(email, "sam.lee@acme-store.com");
    await d.choose(page.locator("#invite-role"), "Editor");
    await d.click(page.getByRole("button", { name: "Create invite link" }), { pause: 2200 });
    await d.shot("invite", { mark: [email, page.locator("#invite-role"), page.getByLabel("Invite link")] });

    await d.step(800);
    await d.click(page.locator("#invite-role"), { pause: 2200 });
    await d.shot("roles", { mark: [page.getByRole("listbox")] });
    await page.keyboard.press("Escape");
    await d.sleep(600);

    await d.step(1000);
    const newWorkspace = page.locator("#new-workspace");
    await newWorkspace.scrollIntoViewIfNeeded();
    await d.type(newWorkspace, "Sales team");
    await d.click(page.getByRole("button", { name: "Create", exact: true }), { pause: 2800 });
    await d.shot("workspaces", { mark: [page.locator("#workspaces-title")] });

    await d.step(1000);
    await d.click(page.getByLabel("Back to Agentflow").first(), { pause: 2500 });
    const switcher = page.getByRole("button", { name: /Sales team|workspace/i }).first();
    await d.click(switcher, { pause: 1500 });
    await d.shot("switcher", { mark: [page.getByRole("menu").or(page.getByRole("listbox")).first()] });
    await d.click(page.getByRole("menuitemradio", { name: /Priya Sharma's workspace/ }), { pause: 3000 });

    await d.step(1000);
    await d.click(nav.getByRole("button", { name: "Team" }), { pause: 2500 });
    const sso = page.locator("#sso-title");
    await sso.scrollIntoViewIfNeeded();
    await d.move(sso);
    await d.sleep(1500);
    await d.shot("sso", { mark: [sso, page.locator("#sso-issuer")] });

    await d.step(1000);
    const audit = page.locator("#audit-title");
    await audit.scrollIntoViewIfNeeded();
    await d.move(audit);
    await d.sleep(2000);
    await d.shot("audit", { mark: [audit] });

    await d.step(1000);
    const account = page.locator("#account-title");
    await account.scrollIntoViewIfNeeded();
    await d.move(page.locator("#new-password"));
    await d.move(page.getByRole("button", { name: "Sign out everywhere else" }));
    await d.sleep(1200);
    await d.shot("account", { mark: [page.locator("#current-password"), page.locator("#new-password"), page.getByRole("button", { name: "Sign out everywhere else" })] });

    await d.step(1000);
    await page.goto(`${APP}/workspace/billing`);
    await page.getByText("Plan and usage").first().waitFor();
    await d.sleep(2500);
    await d.move(page.getByRole("meter").first());
    await d.shot("billing", { mark: [page.locator("#usage-title"), page.locator("#plans-title")] });
    await d.sleep(1500);
  });
}

if (process.argv[1].endsWith("ch6.mjs")) await runCh6({ record: process.argv.includes("--record") });
