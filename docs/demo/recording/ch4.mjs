import { chapter, APP, api } from "./rec.mjs";

export const CH4 = {
  slug: "4-knowledge",
  label: "Knowledge and tools",
  title: "Keys, knowledge, tools and assistants",
  subtitle: "Bring your own model key, give agents your documents and actions, and build an assistant",
  steps: [
    { title: "Credentials, variables and API keys", text: "Everything your flows need to call models and services, kept per workspace." },
    { title: "Add your model key", text: "Each workspace brings its own OpenAI, Anthropic, Google or Azure key. It is encrypted and never shown again." },
    { title: "Add a variable", text: "Variables hold values your flows reuse, such as a support email. Use them as {{ $vars.name }}." },
    { title: "Create an API key", text: "Apps call your flows with an API key. It is shown once, so copy it somewhere safe." },
    { title: "Create a document store", text: "A store holds the knowledge your agents search: files, web pages or pasted text." },
    { title: "Add your content", text: "Paste the text, check how it splits into chunks, then process it into the store." },
    { title: "Search the store", text: "Try a question to see which chunks an agent would read." },
    { title: "Create a tool", text: "Tools are actions an agent can take: call your HTTPS API, run JavaScript, or connect an MCP server." },
    { title: "Test the tool", text: "Run the tool with sample input and see exactly what comes back." },
    { title: "Build an assistant", text: "An assistant is one agent set up from a form: instructions, model, knowledge and tools." },
  ],
};

const HELP_TEXT = `Refunds
Refunds go back to the original card within 5 working days. Orders can be returned within 30 days of delivery.

Shipping
Standard delivery takes 2 to 4 working days. Express delivery arrives the next working day if ordered before 2 pm.

Order changes
You can change the address or cancel an order until it is packed, usually within one hour of ordering.`;

export async function runCh4(options = {}) {
  return chapter({ ...CH4, ...options }, async (d) => {
    const { page } = d;
    await page.goto(`${APP}/api/auth/me`);
    // A clean start for this chapter's own items.
    for (const [list, key, base] of [["/api/credentials", "credentials", "/api/credentials"], ["/api/variables", "variables", "/api/variables"], ["/api/apikeys", "keys", "/api/apikeys"], ["/api/document-stores", "stores", "/api/document-stores"], ["/api/tools", "tools", "/api/tools"]]) {
      const { body } = await api(page, list);
      for (const item of body[key] ?? []) await api(page, `${base}/${item.id}`, { method: "DELETE" });
    }
    const { body: flows } = await api(page, "/api/flows");
    for (const flow of flows.flows.filter((item) => item.kind === "assistant")) await api(page, `/api/flows/${flow.id}`, { method: "DELETE" });
    await page.goto(`${APP}/`);
    await page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Credentials and variables" }).waitFor();
    await d.sleep(2000);
    await d.begin();

    await d.step(1000);
    await d.click(page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Credentials and variables" }), { pause: 2200 });
    await d.shot("resources", { mark: [page.getByRole("tab", { name: /Credentials/ }), page.getByRole("tab", { name: /Variables/ }), page.getByRole("tab", { name: /API keys/ })] });

    await d.step(1000);
    await d.type(page.locator("#credential-name"), "Team OpenAI key");
    await d.type(page.getByPlaceholder("sk-…").first(), "sk-proj-demo-0000000000000000", { delay: 20 });
    await d.shot("credential", { mark: [page.locator("#credential-name"), page.locator("#credential-provider"), page.getByPlaceholder("sk-…").first()] });
    await d.click(page.getByRole("button", { name: "Save credential" }), { pause: 1800 });

    await d.step(1000);
    await d.click(page.getByRole("tab", { name: /Variables/ }), { pause: 1200 });
    await d.type(page.locator("#variable-name"), "support_email");
    await d.type(page.locator("#variable-value"), "help@acme-store.com");
    await d.shot("variable", { mark: [page.locator("#variable-name"), page.locator("#variable-value")] });
    await d.click(page.getByRole("button", { name: /Save variable|Add variable/ }).first(), { pause: 1800 });

    await d.step(1000);
    await d.click(page.getByRole("tab", { name: /API keys/ }), { pause: 1200 });
    await d.type(page.locator("#api-key-name"), "Website backend");
    await d.click(page.getByRole("button", { name: /Create key|Create API key/ }).first(), { pause: 2000 });
    await d.shot("api-key", { mark: [page.locator("#api-key-name")] });
    await d.sleep(800);

    await d.step(1000);
    await d.click(page.getByLabel("Back to Agentflow").first(), { pause: 1500 });
    await page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Document stores" }).waitFor();
    await d.sleep(800);
    await d.click(page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Document stores" }), { pause: 2200 });
    await d.type(page.locator("#store-name"), "Help centre");
    await d.type(page.locator("#store-description"), "Refunds, shipping and order changes", { delay: 25 });
    const semantic = page.locator("label").filter({ hasText: "Semantic search" }).locator("input");
    if (await semantic.isChecked()) await d.click(semantic, { pause: 400 });
    await d.shot("store", { mark: [page.locator("#store-name"), page.getByRole("button", { name: "Create store" })] });
    await d.click(page.getByRole("button", { name: "Create store" }), { pause: 1800 });
    await d.click(page.getByRole("button", { name: /^Help centre/ }), { pause: 1800 });

    await d.step(1000);
    await d.click(page.getByRole("button", { name: /Plain text/ }), { pause: 800 });
    await d.type(page.locator("#store-text-name"), "Help centre basics");
    await page.locator("#store-text").fill(HELP_TEXT);
    await d.click(page.locator("#store-text"), { pause: 600 });
    await d.click(page.getByRole("button", { name: "Preview chunks" }), { pause: 2200 });
    await d.shot("preview", { mark: [page.getByRole("button", { name: /Plain text/ }), page.locator("#store-text"), page.getByRole("button", { name: "Preview chunks" })] });
    await d.click(page.getByRole("button", { name: "Process and upsert" }), { pause: 1500 });
    await page.getByText(/Help centre basics/).nth(1).waitFor({ timeout: 60000 }).catch(() => undefined);
    await page.waitForFunction(() => !document.body.innerText.includes("Processing"), null, { timeout: 90000 }).catch(() => undefined);
    await d.sleep(1500);
    await d.shot("processed", { mark: [page.getByText("Loaders", { exact: true })] });

    await d.step(800);
    const query = page.getByLabel("Search query");
    await d.type(query, "How long do refunds take?");
    await d.click(page.getByRole("button", { name: "Search", exact: true }), { pause: 2500 });
    await query.scrollIntoViewIfNeeded();
    await d.sleep(800);
    await d.shot("search", { mark: [query] });

    await d.step(1000);
    await page.goto(`${APP}/workspace/tools`);
    await page.locator("#tool-name").waitFor();
    await d.sleep(1200);
    await d.type(page.locator("#tool-name"), "lookup_order");
    await d.type(page.locator("#tool-description"), "Looks up an order's status by order number. Use it when someone asks where their order is.", { delay: 12 });
    await d.type(page.locator("#tool-endpoint"), "https://httpbin.org/anything/orders", { delay: 25 });
    await d.click(page.getByRole("button", { name: "Add input" }), { pause: 500 });
    await d.type(page.locator('input[aria-label="Input 1 name"]'), "order_id");
    await d.type(page.locator('input[aria-label="Input 1 description"]'), "The order number, for example 1042");
    await d.shot("tool", { mark: [page.locator("#tool-kind"), page.locator("#tool-name"), page.locator("#tool-endpoint"), page.locator('input[aria-label="Input 1 name"]')] });
    await d.click(page.getByRole("button", { name: "Save tool" }), { pause: 2000 });

    await d.step(1000);
    const args = page.locator("#test-args");
    await args.scrollIntoViewIfNeeded();
    await d.type(args, '{"order_id": "1042"}');
    await d.click(page.getByRole("button", { name: "Run test" }), { pause: 3500 });
    await d.shot("tool-test", { mark: [args, page.getByRole("button", { name: "Run test" })] });

    await d.step(1000);
    await page.goto(`${APP}/workspace/assistants`);
    await page.locator("#assistant-name").waitFor();
    await d.sleep(1200);
    await d.type(page.locator("#assistant-name"), "Shop assistant");
    await d.type(page.locator("#assistant-description"), "Answers shoppers from the help centre and looks up orders.", { delay: 18 });
    const instructions = page.getByLabel("System instructions");
    await d.type(instructions, "You help Acme Store shoppers. Answer from the help centre, look up orders with lookup_order, and keep replies short and friendly.", { delay: 10 });
    await d.shot("assistant", { mark: [page.locator("#assistant-name"), page.getByLabel("Your API key"), instructions] });
    await d.click(page.getByRole("button", { name: "Save assistant" }), { pause: 2500 });
    await d.shot("assistant-saved", { mark: [page.getByRole("button", { name: /Shop assistant/ }).first()] });
  });
}

if (process.argv[1].endsWith("ch4.mjs")) await runCh4({ record: process.argv.includes("--record") });
