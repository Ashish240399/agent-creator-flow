#!/usr/bin/env node
// A visible click-through of the Flows list, the builder's test chat and Conversations, in a real browser,
// against a running app and its real database. No mocks and no model key: the flow answers with a Direct Reply.
//
//   npm run e2e:browser                        opens Edge or Chrome and clicks through, slowly
//   E2E_APP_URL=http://localhost:3001 npm run e2e:browser
//   E2E_SLOWMO=0 E2E_HEADLESS=1 npm run e2e:browser   fast and without a window
//
// A banner at the top of the page names each step. A screenshot of every step goes to e2e-screens/.
// It registers a throwaway account and deletes the flows it made. Use a test database.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const APP = (process.env.E2E_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const HEADLESS = process.env.E2E_HEADLESS === "1";
const SLOWMO = Number(process.env.E2E_SLOWMO ?? 350);
const OUT = "e2e-screens";
mkdirSync(OUT, { recursive: true });

const REPLY = "Here is **bold text**, a [link](https://example.com) and code:\n\n```js\nconsole.log(1)\n```";
const node = (id, nodeType, config, x) => ({ id, type: "agentFlowNode", position: { x, y: 200 }, data: { nodeType, label: id, config } });
const flowData = {
  nodes: [node("start", "start", { flowState: [] }, 0), node("reply", "directReply", { message: REPLY }, 300)],
  edges: [{ id: "e1", source: "start", target: "reply" }],
};

/** Opens the installed Chrome or Edge first, so no browser download is needed; falls back to Playwright's own. */
async function launch() {
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      return await chromium.launch({ headless: HEADLESS, slowMo: SLOWMO, ...(channel ? { channel } : {}) });
    } catch (error) {
      if (!channel) throw new Error(`No browser found. Install Chrome or Edge, or run: npx playwright install chromium\n${error.message}`);
    }
  }
}

try {
  await fetch(APP, { method: "HEAD" });
} catch {
  console.error(`Nothing is answering at ${APP}. Start the app first (npm run dev), or set E2E_APP_URL.`);
  process.exit(1);
}

const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP }).catch(() => undefined);
const page = await context.newPage();
const problems = [];
page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error" && !/Failed to load resource|favicon/.test(message.text())) problems.push(`console: ${message.text().slice(0, 300)}`);
});
page.on("response", (response) => {
  if (response.status() >= 500) problems.push(`HTTP ${response.status()} from ${response.request().method()} ${new URL(response.url()).pathname}`);
});

let number = 0;
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);

async function banner(text) {
  await page.evaluate((label) => {
    let el = document.getElementById("__e2e_banner");
    if (!el) {
      el = document.createElement("div");
      el.id = "__e2e_banner";
      el.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;background:#111827;color:#fff;font:600 14px/1.4 system-ui,sans-serif;padding:8px 14px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.3);pointer-events:none;max-width:90vw";
      document.body.appendChild(el);
    }
    el.textContent = label;
  }, text).catch(() => undefined);
}

async function step(name, run) {
  number += 1;
  const label = `${String(number).padStart(2, "0")}. ${name}`;
  await banner(label);
  try {
    await run();
    await banner(`${label}  ✓`);
    await page.screenshot({ path: `${OUT}/${String(number).padStart(2, "0")}-${slug(name)}.png` });
    console.log(`  ok   ${label}`);
  } catch (error) {
    await banner(`${label}  ✗ FAILED`);
    await page.screenshot({ path: `${OUT}/${String(number).padStart(2, "0")}-${slug(name)}-FAILED.png` }).catch(() => undefined);
    console.log(`  FAIL ${label}`);
    throw error;
  }
}

const api = context.request;
const made = new Set();
let flowId;
let importedId;
const NAME = "E2E walkthrough bot";

try {
  console.log(`Browser click-through against ${APP}${HEADLESS ? "" : " (watch the browser window)"}`);

  await step("sign up a throwaway account", async () => {
    const email = `e2e-browser-${randomBytes(6).toString("hex")}@example.test`;
    const response = await api.post(`${APP}/api/auth/register`, { data: { name: "E2E browser", email, password: `Pw-${randomBytes(12).toString("hex")}` } });
    assert.equal(response.status(), 201, await response.text());
    const created = await api.post(`${APP}/api/flows`, { data: { name: "E2E browser bot", flowData } });
    assert.equal(created.status(), 201, await created.text());
    flowId = (await created.json()).flow.id;
    made.add(flowId);
    await page.goto(`${APP}/workspace/flows`);
  });

  await step("Flows list shows the flow card", async () => {
    await page.getByRole("link", { name: "E2E browser bot", exact: true }).waitFor();
    await page.getByRole("listitem").filter({ hasText: "E2E browser bot" }).getByText("Direct Reply", { exact: true }).waitFor();
  });

  await step("search narrows the list, Clear search brings it back", async () => {
    const search = page.getByRole("searchbox", { name: "Search flows" });
    await search.fill("no such flow");
    await page.getByRole("heading", { name: /Nothing matches/ }).waitFor();
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.getByRole("link", { name: "E2E browser bot", exact: true }).waitFor();
  });

  await step("rename through the dialog", async () => {
    await page.getByRole("button", { name: "Rename E2E browser bot" }).click();
    const dialog = page.getByRole("dialog", { name: "Rename flow" });
    await dialog.waitFor();
    await dialog.getByLabel("Name").fill(NAME);
    await dialog.getByLabel("Name").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("link", { name: NAME, exact: true }).waitFor();
  });

  await step("duplicate makes a copy", async () => {
    await page.getByRole("button", { name: `Duplicate ${NAME}` }).click();
    await page.getByRole("status").filter({ hasText: `Made "${NAME} (copy)"` }).waitFor();
    await page.getByRole("link", { name: `${NAME} (copy)`, exact: true }).waitFor();
    const href = await page.getByRole("link", { name: `${NAME} (copy)`, exact: true }).getAttribute("href");
    made.add(decodeURIComponent(href.split("flowId=")[1]));
  });

  await step("table view, then back to cards", async () => {
    await page.getByRole("button", { name: "Show as table" }).click();
    await page.getByRole("table").waitFor();
    await page.getByRole("table").getByText(NAME, { exact: true }).first().waitFor();
    await page.getByRole("button", { name: "Show as cards" }).click();
    await page.getByRole("listitem").first().waitFor();
  });

  let exportPath;
  await step("export downloads a JSON file", async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: `Export ${NAME} as JSON` }).click()]);
    assert.match(download.suggestedFilename(), /\.json$/);
    exportPath = `${OUT}/${download.suggestedFilename()}`;
    await download.saveAs(exportPath);
    assert.equal(JSON.parse(readFileSync(exportPath, "utf8")).name, NAME);
  });

  await step("import that file opens the new flow in the builder", async () => {
    await page.getByLabel("Flow file to import").setInputFiles(exportPath);
    await page.waitForURL(/\/\?flowId=/);
    importedId = decodeURIComponent(new URL(page.url()).searchParams.get("flowId"));
    made.add(importedId);
    await page.waitForLoadState("networkidle");
  });

  await step("open the original flow from the Flows list", async () => {
    await page.goto(`${APP}/workspace/flows`);
    // The imported flow has the same name, so pick the original by its link.
    await page.getByRole("link", { name: NAME, exact: true }).and(page.locator(`[href="/?flowId=${flowId}"]`)).click();
    await page.waitForURL(new RegExp(`flowId=${flowId}`));
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Message your agent").waitFor();
  });

  await step("test chat answers, with the Markdown rendered", async () => {
    const box = page.getByLabel("Message your agent");
    await box.fill("Hello from the browser");
    await box.press("Enter");
    await page.locator("strong", { hasText: "bold text" }).first().waitFor({ timeout: 30_000 });
    await page.locator("pre code", { hasText: "console.log(1)" }).first().waitFor();
    const link = page.getByRole("link", { name: "link", exact: true }).first();
    assert.match(await link.getAttribute("href"), /^https:\/\/example\.com\/?$/);
    // The canvas node previews the raw text on purpose; the chat answer must not show the asterisks.
    const answer = await page.locator("strong", { hasText: "bold text" }).first().locator("xpath=..").innerText();
    assert.ok(!answer.includes("**"), `the answer shows raw Markdown: ${answer}`);
  });

  await step("Copy code button copies the code", async () => {
    await page.getByRole("button", { name: "Copy code" }).first().click();
    await page.getByRole("button", { name: "Copied" }).first().waitFor();
  });

  await step("All conversations opens this flow's Conversations", async () => {
    await page.getByRole("link", { name: "All conversations" }).click();
    await page.waitForURL(new RegExp(`/workspace/flows/${flowId}/messages`));
    await page.getByRole("button", { name: /Hello from the browser/ }).waitFor();
    const totals = (await page.locator("dl[aria-label^='Totals'] dd").allInnerTexts()).map((text) => text.trim());
    assert.equal(totals[0], "1", `conversations tile shows ${totals[0]}`);
    assert.equal(totals[1], "2", `messages tile shows ${totals[1]}`);
  });

  await step("open the transcript", async () => {
    await page.getByRole("button", { name: /Hello from the browser/ }).click();
    const transcript = page.getByRole("region", { name: "Transcript" });
    await transcript.getByRole("article").first().waitFor();
    assert.equal(await transcript.getByRole("article").count(), 2);
    await transcript.locator("strong", { hasText: "bold text" }).waitFor();
  });

  await step("filters: API and widget hides the test chat, Clear filters brings it back", async () => {
    await page.getByLabel("Source").click();
    await page.getByRole("option", { name: "API and widget" }).click();
    await page.getByRole("heading", { name: "No conversations match these filters" }).waitFor();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.getByRole("button", { name: /Hello from the browser/ }).waitFor();
  });

  await step("export the conversations", async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export JSON" }).click()]);
    const file = `${OUT}/${download.suggestedFilename()}`;
    await download.saveAs(file);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).conversations.length, 1);
  });

  await step("delete the conversation (Keep first, then Delete)", async () => {
    await page.getByRole("button", { name: /Hello from the browser/ }).click();
    const transcript = page.getByRole("region", { name: "Transcript" });
    await transcript.getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete this conversation?" });
    await dialog.getByRole("button", { name: "Keep" }).click();
    await dialog.waitFor({ state: "hidden" });
    await transcript.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete conversation" }).click();
    await page.getByRole("status").filter({ hasText: "Deleted 2 messages." }).waitFor();
    await page.getByRole("heading", { name: "No conversations yet" }).waitFor();
  });

  await step("phone width (390px): no sideways scroll", async () => {
    await page.goto(`${APP}/workspace/flows`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: NAME, exact: true }).first().waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
  });

  await step("dark mode", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await page.getByRole("link", { name: NAME, exact: true }).first().waitFor();
    await page.waitForTimeout(300);
  });

  await step("delete every flow it made (Keep it first, then Delete flow)", async () => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("button", { name: `Delete ${NAME} (copy)` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Keep it" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    for (let left = await page.getByRole("button", { name: /^Delete / }).count(); left > 0; left -= 1) {
      const button = page.getByRole("button", { name: /^Delete / }).first();
      const label = await button.getAttribute("aria-label");
      await button.click();
      await page.getByRole("dialog").getByRole("button", { name: "Delete flow" }).click();
      await page.getByRole("status").filter({ hasText: `Deleted "${label.replace(/^Delete /, "")}"` }).waitFor();
    }
    await page.getByRole("heading", { name: "No flows yet" }).waitFor();
    made.clear();
  });

  console.log(`\n${number} steps passed. Screenshots are in ${OUT}/.`);
} catch (error) {
  console.error(`\nStopped at step ${number}. The screenshot ending in -FAILED.png in ${OUT}/ shows the page at that moment.\n`);
  console.error(error);
  process.exitCode = 1;
} finally {
  for (const id of made) await api.delete(`${APP}/api/flows/${id}`).catch(() => undefined);
  if (problems.length) {
    console.log(`\nProblems the browser saw along the way (${problems.length}):`);
    for (const problem of [...new Set(problems)]) console.log(`  - ${problem}`);
    process.exitCode = 1;
  }
  if (!HEADLESS && SLOWMO > 0) await page.waitForTimeout(2500).catch(() => undefined);
  await browser.close();
}
