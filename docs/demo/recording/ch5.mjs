import fs from "node:fs";
import { chapter, APP, api } from "./rec.mjs";

export const CH5 = {
  slug: "5-monitor",
  label: "Monitor and improve",
  title: "Monitor, review and evaluate",
  subtitle: "Every run, every conversation, traces to your analytics tool, and evaluations",
  steps: [
    { title: "Executions", text: "Every run is logged: from the test chat, the API, the widget and MCP. Filter by flow, state or date." },
    { title: "Inspect a run", text: "Open a run to see each step's input, output and timing, and which branch was taken." },
    { title: "Conversations", text: "Read whole conversations per flow, with the feedback people gave each answer." },
    { title: "Send traces to analytics", text: "Configuration > Analytics sends every run to Langfuse or LangSmith, with a span per step." },
    { title: "Create an evaluation dataset", text: "Evaluations score a flow against questions with expected answers. Import them from a CSV." },
    { title: "Choose how to score", text: "Pick a flow, a dataset and the checks: exact match, contains, a pattern, valid JSON or an AI judge." },
    { title: "Read the results", text: "The run works through every row in the background. See pass rates, timing and each answer." },
    { title: "Compare two runs", text: "Run again with different checks or after changing the flow, then compare row by row." },
  ],
};

export async function runCh5(options = {}) {
  const csv = new URL("./eval-questions.csv", import.meta.url).pathname;
  fs.writeFileSync(csv, [
    "question,expected",
    "I'd like a refund for order 1042,refund",
    "Can I get a refund? The item arrived broken.,refund",
    "Where is my order?,get back to you",
    "Do you ship to Canada?,get back to you",
    "My parcel is late,refund",
  ].join("\n"));
  return chapter({ ...CH5, ...options }, async (d) => {
    const { page } = d;
    await page.goto(`${APP}/api/auth/me`);
    for (const [list, key, base] of [["/api/evaluations/runs", "runs", "/api/evaluations/runs"], ["/api/evaluations/datasets", "datasets", "/api/evaluations/datasets"]]) {
      const { body } = await api(page, list);
      for (const item of body[key] ?? []) await api(page, `${base}/${item.id}`, { method: "DELETE" });
    }
    const { body } = await api(page, "/api/flows");
    const flow = body.flows.find((item) => item.name === "Order help desk");
    await page.goto(`${APP}/?flowId=${flow.id}`);
    await page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Executions" }).waitFor();
    await d.sleep(2500);
    await d.begin();

    await d.step(1000);
    await d.click(page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Executions" }), { pause: 2500 });
    await d.shot("executions", { mark: [page.getByLabel("Execution list")] });

    await d.step(1000);
    const firstRow = page.getByLabel("Execution list").locator("tbody tr").first();
    await d.click(firstRow.locator("td").nth(2), { pause: 2500 });
    await d.shot("execution-detail", { mark: [page.getByLabel("Execution detail")] });
    await d.sleep(1200);

    await d.step(1000);
    await page.goto(`${APP}/workspace/flows`);
    await page.getByRole("link", { name: "Conversations with Order help desk" }).waitFor();
    await d.sleep(800);
    await d.click(page.getByRole("link", { name: "Conversations with Order help desk" }), { pause: 2500 });
    const conversation = page.getByLabel("Conversations").locator("button, a").first();
    await d.click(conversation, { pause: 2500 });
    await d.shot("conversations", { mark: [page.getByLabel("Transcript")] });

    await d.step(1000);
    await page.goto(`${APP}/?flowId=${flow.id}`);
    await page.getByRole("button", { name: "Configuration" }).waitFor();
    await d.sleep(1500);
    await d.click(page.getByRole("button", { name: "Configuration" }), { pause: 1500 });
    await d.click(page.getByRole("dialog").getByRole("tab", { name: "Analytics" }), { pause: 1200 });
    await d.click(page.getByRole("switch", { name: "Send traces to Langfuse" }), { pause: 1500 });
    await d.shot("analytics", { mark: [page.getByRole("switch", { name: "Send traces to Langfuse" }), page.getByRole("switch", { name: "Send traces to LangSmith" })] });
    await d.click(page.getByRole("switch", { name: "Send traces to Langfuse" }), { pause: 600 });
    await d.click(page.getByRole("button", { name: "Close" }).last(), { pause: 800 });

    await d.step(1000);
    await d.click(page.locator(`nav[aria-label="Main navigation"]`).getByRole("button", { name: "Evaluations" }), { pause: 2500 });
    await d.click(page.getByRole("tab", { name: "Datasets" }), { pause: 1000 });
    await d.click(page.getByRole("button", { name: "New dataset" }), { pause: 800 });
    await d.click(page.getByRole("button", { name: "Import CSV" }), { pause: 300 });
    await page.getByLabel("CSV file to import").setInputFiles(csv);
    await d.sleep(1200);
    await d.type(page.locator("#dataset-name"), "Order questions");
    await d.shot("dataset", { mark: [page.getByRole("button", { name: "Import CSV" }), page.locator("#dataset-name")] });
    await d.click(page.getByRole("button", { name: "Save dataset" }), { pause: 1800 });

    await d.step(1000);
    await d.click(page.getByRole("tab", { name: "Runs" }), { pause: 1200 });
    await d.choose(page.getByLabel("Flow", { exact: true }), "Order help desk");
    await d.choose(page.getByLabel("Dataset", { exact: true }), /Order questions/);
    await d.click(page.getByRole("checkbox", { name: /Matches pattern/ }), { pause: 500 });
    await d.type(page.getByLabel("Pattern", { exact: true }), "^(Sorry|Thanks)");
    await d.shot("new-run", { mark: [page.getByLabel("Flow", { exact: true }), page.getByLabel("Dataset", { exact: true }), page.getByRole("checkbox", { name: /Contains expected/ }), page.getByRole("checkbox", { name: /Matches pattern/ })] });
    await d.click(page.getByRole("button", { name: "Start run" }), { pause: 1000 });

    await d.step(800);
    await page.getByRole("heading", { name: /Order help desk on Order questions/ }).getByText("Done").waitFor({ timeout: 120000 });
    await d.sleep(1200);
    const detail = page.getByRole("region", { name: /Order help desk on Order questions/ }).or(page.locator("section").filter({ has: page.getByRole("heading", { name: /Order help desk on Order questions/ }) })).first();
    await detail.scrollIntoViewIfNeeded();
    await d.move(detail.locator("dl"));
    await d.shot("results", { mark: [detail.locator("dl")] });
    await page.mouse.wheel(0, 500);
    await d.sleep(2000);

    await d.step(1000);
    await page.mouse.wheel(0, -2000);
    await d.sleep(600);
    await d.click(page.getByRole("checkbox", { name: /Exact match/ }), { pause: 400 });
    await d.click(page.getByRole("checkbox", { name: /Matches pattern/ }), { pause: 400 });
    await d.type(page.getByLabel("Name (optional)"), "Stricter: exact match");
    await d.click(page.getByRole("button", { name: "Start run" }), { pause: 1000 });
    await page.getByRole("heading", { name: /Stricter: exact match/ }).getByText("Done").waitFor({ timeout: 120000 });
    await d.choose(page.getByLabel("Compare with an earlier run"), /Order help desk on Order questions/);
    await page.getByText(/now pass/).waitFor();
    await page.getByLabel("Compare with an earlier run").scrollIntoViewIfNeeded();
    await d.sleep(2500);
    await d.shot("compare", { mark: [page.getByLabel("Compare with an earlier run"), page.getByText(/now pass/)] });
  });
}

if (process.argv[1].endsWith("ch5.mjs")) await runCh5({ record: process.argv.includes("--record") });
