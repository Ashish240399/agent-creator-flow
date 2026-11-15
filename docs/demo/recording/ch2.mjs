import { chapter, APP } from "./rec.mjs";

export const CH2 = {
  slug: "2-organise",
  label: "Organise flows",
  title: "Organise flows and use templates",
  subtitle: "Categories, search, copies, exports, and ready-made templates",
  steps: [
    { title: "All your flows", text: "The Flows page lists every agent flow and assistant in the workspace." },
    { title: "Add categories", text: "The tag button labels a flow, so you can group support, sales or internal flows." },
    { title: "Duplicate a flow", text: "Duplicate makes a private copy to try changes on. Rename it from the pencil button." },
    { title: "Filter and search", text: "Click a category to show only its flows. Search matches names, descriptions and categories." },
    { title: "Table view", text: "Switch to the table for a compact list with categories, steps and last update." },
    { title: "Export as JSON", text: "Export downloads the flow as a file. Keys stay behind; whoever imports it picks their own." },
    { title: "Save as a template", text: "Turn a flow you like into a template your whole workspace can start from." },
    { title: "Browse templates", text: "Built-in templates cover routing, approvals, RAG, SQL and multi-agent patterns. Preview any of them." },
    { title: "Your templates", text: "Templates you saved are under Yours, next to the built-in ones." },
    { title: "Start from a template", text: "Use template copies it into a new flow on the canvas, ready to adjust." },
  ],
};

export async function runCh2(options = {}) {
  return chapter({ ...CH2, ...options }, async (d) => {
    const { page } = d;
    await page.goto(`${APP}/?flowId=`);
    await page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Flows", exact: true }).waitFor();
    await d.sleep(1500);
    await d.begin();

    await d.step(1200);
    await d.click(page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Flows", exact: true }), { pause: 2200 });
    await page.getByText("Order help desk").first().waitFor();
    await d.shot("list", { mark: [page.locator("main li").first()] });

    await d.step(1000);
    await d.click(page.getByRole("button", { name: "Categories for Order help desk" }), { pause: 700 });
    await d.type(page.getByRole("textbox", { name: "Categories" }), "Support, Customer");
    await d.shot("categories", { mark: [page.getByRole("textbox", { name: "Categories" }), page.getByRole("button", { name: "Save categories" })] });
    await d.click(page.getByRole("button", { name: "Save categories" }), { pause: 1500 });

    await d.step(1000);
    await d.click(page.getByRole("button", { name: "Duplicate Order help desk" }), { pause: 2000 });
    await d.shot("duplicate", { mark: [page.getByRole("status")] });
    await d.click(page.getByRole("button", { name: "Rename Order help desk (copy)" }), { pause: 700 });
    await d.type(page.locator("#rename-flow"), "Returns desk");
    await d.click(page.getByRole("button", { name: "Save name" }), { pause: 1500 });
    await d.click(page.getByRole("button", { name: "Categories for Returns desk" }), { pause: 700 });
    await d.type(page.getByRole("textbox", { name: "Categories" }), "Returns, Customer");
    await d.click(page.getByRole("button", { name: "Save categories" }), { pause: 1500 });

    await d.step(1000);
    const chips = page.getByRole("group", { name: "Filter by category" });
    await d.click(chips.getByRole("button", { name: /^Support/ }), { pause: 1500 });
    await d.shot("filter", { mark: [chips] });
    await d.click(chips.getByRole("button", { name: /^All/ }), { pause: 900 });
    await d.type(page.getByRole("searchbox", { name: "Search flows" }), "returns", { delay: 70 });
    await d.sleep(1200);
    await d.shot("search", { mark: [page.getByRole("searchbox", { name: "Search flows" })] });
    await page.getByRole("searchbox", { name: "Search flows" }).fill("");

    await d.step(1000);
    await d.click(page.getByRole("button", { name: "Show as table" }), { pause: 1800 });
    await d.shot("table", { mark: [page.getByRole("button", { name: "Show as table" })] });
    await d.click(page.getByRole("button", { name: "Show as cards" }), { pause: 800 });

    await d.step(1000);
    const download = page.waitForEvent("download").catch(() => null);
    await d.click(page.getByRole("button", { name: "Export Order help desk as JSON" }), { pause: 1500 });
    await download;
    await d.shot("export", { mark: [page.getByRole("button", { name: "Export Order help desk as JSON" }), page.getByRole("status")] });

    await d.step(1000);
    await d.click(page.getByRole("button", { name: "Save Order help desk as a template" }), { pause: 900 });
    await d.type(page.locator("#template-description"), "Routes refund requests to a refund reply and everything else to a general reply.", { delay: 14 });
    await d.type(page.locator("#template-usecases"), "support, routing");
    await d.shot("save-template", { mark: [page.locator("#template-name"), page.locator("#template-description"), page.getByRole("button", { name: "Save template" })] });
    await d.click(page.getByRole("button", { name: "Save template" }), { pause: 1800 });

    await d.step(1000);
    await d.click(page.getByRole("link", { name: "Templates" }).first(), { pause: 2200 });
    await page.getByText("Reply with human approval").waitFor();
    await d.click(page.getByRole("group", { name: "Filter by use case" }).getByRole("button", { name: /approval/ }), { pause: 1200 });
    const card = page.locator("li, article").filter({ hasText: "Reply with human approval" }).last();
    await d.click(card.getByRole("button", { name: "Preview" }), { pause: 2500 });
    await d.shot("preview", { mark: [page.getByRole("dialog")] });
    await page.keyboard.press("Escape");
    await d.sleep(600);

    await d.step(1000);
    await d.click(page.getByRole("tab", { name: /Yours/ }), { pause: 1600 });
    await d.shot("yours", { mark: [page.getByRole("tab", { name: /Yours/ })] });
    await d.click(page.getByRole("tab", { name: "Built-in" }), { pause: 900 });

    await d.step(1000);
    const router = page.getByRole("button", { name: "Use template Support desk router" });
    await d.click(router, { pause: 1000 });
    await page.waitForURL(/flowId=[0-9a-f-]{36}/, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length > 2, null, { timeout: 30000 });
    await d.click(page.getByRole("button", { name: "Fit View" }), { pause: 1800 });
    await d.shot("from-template", { mark: [page.getByLabel("Flow name")] });
  });
}

if (process.argv[1].endsWith("ch2.mjs")) await runCh2({ record: process.argv.includes("--record") });
