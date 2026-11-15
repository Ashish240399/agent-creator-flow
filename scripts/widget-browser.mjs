#!/usr/bin/env node
// Browser test for the embeddable widget (public/agentstudio.js), with no app server or database.
// A host page on one origin embeds the real widget script from a second origin, which also serves a
// stand-in for the widget's API with real cross-origin requests. Checks: settings load, a streamed
// answer pauses for approval, Send with a note resumes it with the right action, sources and thumbs,
// reload keeps the conversation, "new conversation" clears it, Escape closes the popup, full mode,
// phone width, dark mode, image and file uploads, and the refusal message for a page the flow does not allow.
//
//   npm run test:widget            headless
//   E2E_HEADLESS=0 npm run test:widget

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";

const HOST_PORT = Number(process.env.WIDGET_HOST_PORT ?? 4801);
const API_PORT = Number(process.env.WIDGET_API_PORT ?? 4802);
const PAGE = `http://127.0.0.1:${HOST_PORT}`;
const API = `http://localhost:${API_PORT}`;
const FLOW = "flow-1";
const KEY = "ak_test_key";
const widget = readFileSync(new URL("../public/agentstudio.js", import.meta.url), "utf8");

const requests = [];
let allowPage = true;
let iconUrl = "";
let uploadsConfig;
let startFormConfig;

const sse = (res, frames) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Access-Control-Allow-Origin": PAGE });
  for (const [event, data] of frames) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  res.end();
};

const api = createServer(async (req, res) => {
  const cors = { "Access-Control-Allow-Origin": PAGE, "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS" };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  if (req.url === "/agentstudio.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(widget); }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
  requests.push({ method: req.method, path: req.url, auth: req.headers.authorization, body });
  const json = (status, value) => { res.writeHead(status, { "Content-Type": "application/json", ...cors }); res.end(JSON.stringify(value)); };

  if (req.url === `/api/v1/public-chatbotConfig/${FLOW}`) {
    if (!allowPage) return json(403, { message: "This site is not allowed to use this chat." });
    return json(200, { title: "Support", welcomeMessage: "Hi! Ask me anything.", placeholder: "Ask about your order", starterPrompts: ["Where is my order?"], chatFeedback: true, primaryColor: "#0f766e", footerText: "Acme help centre", footerLink: "https://acme.example/help", showPoweredBy: true, launcherIconUrl: iconUrl, uploads: uploadsConfig, startForm: startFormConfig });
  }
  if (req.url === `/api/v1/prediction/${FLOW}`) {
    if (body.form) return sse(res, [["token", { token: `Quote for ${body.form.company}, ${body.form.seats} seats` }], ["end", { text: "" }]]);
    if (body.question === "Suggest something") {
      return sse(res, [["token", { token: "Here you go." }], ["metadata", { chatMessageId: "msg-3" }], ["followUpPrompts", ["How much is it?", "Can I return it?"]], ["end", { text: "" }]]);
    }
    if (body.question === "How much is it?") return sse(res, [["token", { token: "Five euros." }], ["end", { text: "" }]]);
    if (body.humanInput) {
      return sse(res, [["token", { token: body.humanInput.type === "proceed" ? `Sent. Your note: ${body.humanInput.feedback ?? "none"}` : "Discarded." }], ["metadata", { chatMessageId: "msg-2" }], ["end", { text: "" }]]);
    }
    return sse(res, [
      ["token", { token: "Here is a **draft** reply." }],
      ["sourceDocuments", [{ name: "orders.pdf" }]],
      ["metadata", { chatMessageId: "msg-1" }],
      ["action", { id: "act-1", message: "Send this draft?", feedback: true, buttons: [{ type: "proceed", label: "Send" }, { type: "reject", label: "Discard" }] }],
      ["end", { text: "" }],
    ]);
  }
  if (req.url?.startsWith("/api/v1/feedback")) return json(200, { id: "fb-1" });
  json(404, { message: "Not found" });
});

const host = createServer((req, res) => {
  const full = req.url?.startsWith("/full");
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Host page</title></head>
<body style="margin:0;font-family:sans-serif"><h1>A customer's site</h1>${full ? '<div id="chat" style="height:600px"></div>' : ""}
<script src="${API}/agentstudio.js"></script>
<script>AgentStudio.init({ flowId: "${FLOW}", apiKey: "${KEY}", mode: "${full ? "full" : "popup"}"${full ? ', target: "#chat"' : ""} });</script></body></html>`);
});

await Promise.all([new Promise((resolve) => api.listen(API_PORT, resolve)), new Promise((resolve) => host.listen(HOST_PORT, resolve))]);
const browser = await chromium.launch({ headless: process.env.E2E_HEADLESS !== "0" });
const results = [];

async function check(name, run, contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...contextOptions });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource/.test(message.text())) problems.push(`console: ${message.text()}`); });
  requests.length = 0;
  allowPage = true;
  try {
    await run(page, context);
    assert.deepEqual(problems, []);
    results.push(`ok   ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}: ${String(error.message).replace(/\s+/g, " ").slice(0, 300)}`);
  }
  await context.close();
}

const open = async (page) => {
  await page.goto(PAGE);
  await page.getByRole("button", { name: "Open chat" }).click();
  await page.getByText("Hi! Ask me anything.").waitFor();
};

await check("settings load from the other origin and the bubble opens and closes", async (page) => {
  await open(page);
  assert.equal(await page.getByRole("textbox", { name: "Message" }).getAttribute("placeholder"), "Ask about your order");
  const config = requests.find((request) => request.path.startsWith("/api/v1/public-chatbotConfig"));
  assert.equal(config.auth, `Bearer ${KEY}`);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open chat" }).waitFor();
});

await check("an answer streams, pauses for approval, and Send with a note resumes the same action", async (page) => {
  await open(page);
  await page.getByRole("textbox", { name: "Message" }).fill("Reply to the customer");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Sources: orders.pdf").waitFor();
  const decision = page.getByRole("group", { name: "Your decision" });
  await decision.getByRole("textbox", { name: "Optional feedback" }).fill("add the tracking link");
  await decision.getByRole("button", { name: "Send" }).click();
  await page.getByText("Sent. Your note: add the tracking link").waitFor();
  const resume = requests.filter((request) => request.path === `/api/v1/prediction/${FLOW}`).at(-1);
  assert.deepEqual(resume.body.humanInput, { type: "proceed", feedback: "add the tracking link", actionId: "act-1" });
  assert.equal(resume.auth, `Bearer ${KEY}`);
  assert.ok(resume.body.chatId, "the resume continues the same chat");
});

await check("no thumbs while an answer waits for approval; thumbs up on the approved answer is sent", async (page) => {
  await open(page);
  await page.getByRole("button", { name: "Where is my order?" }).click();
  await page.getByText("Sources: orders.pdf").waitFor();
  assert.equal(await page.getByRole("button", { name: "Helpful", exact: true }).count(), 0);
  await page.getByRole("group", { name: "Your decision" }).getByRole("button", { name: "Send" }).click();
  await page.getByText("Sent. Your note: none").waitFor();
  await page.getByRole("button", { name: "Helpful", exact: true }).click();
  await page.getByRole("button", { name: "Helpful", exact: true, pressed: true }).waitFor();
  const feedback = requests.find((request) => request.path.startsWith("/api/v1/feedback"));
  assert.deepEqual({ messageId: feedback.body.messageId, rating: feedback.body.rating }, { messageId: "msg-2", rating: "THUMBS_UP" });
});

await check("a reload keeps the conversation and New conversation clears it", async (page) => {
  await open(page);
  await page.getByRole("textbox", { name: "Message" }).fill("First question");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Sources: orders.pdf").waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Open chat" }).click();
  await page.getByText("First question").waitFor();
  await page.getByRole("button", { name: "Start a new conversation" }).click();
  await page.getByText("First question").waitFor({ state: "detached" });
});

await check("full mode fills its container", async (page) => {
  await page.goto(`${PAGE}/full`);
  await page.getByText("Hi! Ask me anything.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Open chat" }).count(), 0);
  const box = await page.getByRole("region", { name: "Chat" }).boundingBox();
  assert.ok(box.height > 500, `panel is ${box.height}px tall`);
});

await check("phone width in dark mode: the panel fits the screen", async (page) => {
  await open(page);
  const box = await page.getByRole("dialog", { name: "Chat" }).boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390, `panel spans ${box.x}..${box.x + box.width}`);
  assert.ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), "page scrolls sideways");
}, { viewport: { width: 390, height: 844 }, colorScheme: "dark" });

await check("the footer shows your linked text and Powered by; a custom launcher icon is used", async (page) => {
  iconUrl = "https://acme.example/icon.png";
  await page.route("https://acme.example/icon.png", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34"><circle cx="17" cy="17" r="17" fill="orange"/></svg>' }));
  await page.goto(PAGE);
  const launcher = page.getByRole("button", { name: "Open chat" });
  await launcher.locator("img").waitFor();
  assert.equal(await launcher.locator("img").getAttribute("src"), "https://acme.example/icon.png");
  await launcher.click();
  const link = page.getByRole("link", { name: "Acme help centre" });
  assert.equal(await link.getAttribute("href"), "https://acme.example/help");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  await page.getByText("Powered by Agent Creator").waitFor();
  await page.getByRole("button", { name: "Close chat" }).first().click();
  await launcher.locator("img").waitFor();
  iconUrl = "";
});

await check("uploads: the attach button follows the flow, refuses other types, and sends images and files", async (page) => {
  await open(page);
  assert.equal(await page.getByRole("button", { name: /^Attach/ }).count(), 0, "no attach button when the flow takes no uploads");
  uploadsConfig = {
    images: { enabled: true, maxFiles: 4, maxBytes: 4194304, mimeTypes: ["image/png"] },
    files: { enabled: true, maxFiles: 5, maxBytes: 4194304, extensions: ["txt", "pdf"] },
  };
  await open(page);
  await page.getByRole("button", { name: "Attach images or files" }).waitFor();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
  const input = page.locator("input[type=file]");
  await input.setInputFiles([
    { name: "dot.png", mimeType: "image/png", buffer: png },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "tool.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") },
  ]);
  const chips = page.getByRole("list", { name: "Attachments" });
  await chips.getByText("notes.txt").waitFor();
  await page.getByText("tool.exe: this type of file can't be attached here").waitFor();
  assert.equal(await chips.getByRole("listitem").count(), 2);
  await chips.getByRole("button", { name: "Remove notes.txt" }).click();
  await input.setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }]);
  await chips.getByText("notes.txt").waitFor();
  await page.getByRole("textbox", { name: "Message" }).fill("What is in these?");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Sources: orders.pdf").waitFor();
  const sent = requests.filter((request) => request.path === `/api/v1/prediction/${FLOW}`).at(-1).body;
  assert.deepEqual(sent.uploads.map((item) => [item.type, item.name, item.data.slice(0, 22)]), [
    ["file", "dot.png", "data:image/png;base64,"],
    ["file:full", "notes.txt", "data:text/plain;base64"],
  ]);
  assert.equal(await chips.isHidden(), true, "the chips clear once sent");
  await page.getByRole("img", { name: "dot.png" }).waitFor();
  // After a reload the conversation keeps the names; image previews are not stored.
  await page.reload();
  await page.getByRole("button", { name: "Open chat" }).click();
  await page.getByText("What is in these?").waitFor();
  await page.getByText("dot.png").waitFor();
  uploadsConfig = undefined;
});

await check("follow-up prompts show under the latest answer and send when clicked", async (page) => {
  await open(page);
  await page.getByRole("textbox", { name: "Message" }).fill("Suggest something");
  await page.getByRole("button", { name: "Send message" }).click();
  const group = page.getByRole("group", { name: "Suggested follow-up questions" });
  await group.getByRole("button", { name: "Can I return it?" }).waitFor();
  await group.getByRole("button", { name: "How much is it?" }).click();
  await page.getByText("Five euros.").waitFor();
  assert.equal(requests.filter((request) => request.path === `/api/v1/prediction/${FLOW}`).at(-1).body.question, "How much is it?");
  assert.equal(await group.count(), 0, "suggestions go once a newer answer arrives");
});

await check("a flow that starts with a form shows the form, checks it and sends typed answers", async (page) => {
  startFormConfig = { title: "Get a quote", description: "", fields: [
    { name: "company", label: "Company", type: "string", required: true },
    { name: "seats", label: "Seats", type: "number" },
    { name: "plan", label: "Plan", type: "options", options: ["Basic", "Pro"] },
    { name: "trial", label: "Trial", type: "boolean" },
  ] };
  await open(page);
  const form = page.getByRole("form", { name: "Form" });
  await form.getByText("Get a quote").waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Message" }).isVisible(), false, "the message box is hidden");
  assert.equal(await page.getByRole("button", { name: "Where is my order?" }).count(), 0, "no starter prompts");
  await form.getByRole("button", { name: "Submit" }).click();
  await form.getByText("Fill in Company").waitFor();
  await form.getByLabel("Company *").fill("Acme");
  await form.getByLabel("Seats").fill("12");
  await form.getByLabel("Plan").selectOption("Pro");
  await form.getByLabel("Trial").check();
  await form.getByRole("button", { name: "Submit" }).click();
  await page.getByText("Quote for Acme, 12 seats").waitFor();
  const sent = requests.filter((request) => request.path === `/api/v1/prediction/${FLOW}`).at(-1).body;
  assert.deepEqual(sent.form, { company: "Acme", seats: 12, plan: "Pro", trial: true });
  assert.equal(sent.question, undefined);
  await page.getByText("Company: Acme").waitFor();
  startFormConfig = undefined;
});

await check("a page the flow does not allow sees the refusal message", async (page) => {
  allowPage = false;
  await page.goto(PAGE);
  await page.getByRole("button", { name: "Open chat" }).click();
  await page.getByText("This site is not allowed to use this chat.").waitFor();
});

await browser.close();
api.close();
host.close();
console.log(results.join("\n"));
if (results.some((line) => line.startsWith("FAIL"))) process.exit(1);
