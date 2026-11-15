import { chapter, APP, api } from "./rec.mjs";

export const CH3 = {
  slug: "3-deploy",
  label: "Deploy and share",
  title: "Deploy and share a flow",
  subtitle: "Access, limits, the chat widget, API code, and a public chatbot page",
  steps: [
    { title: "Open the flow's Configuration", text: "Every flow has its own settings for who can call it, how often, and how its chat looks." },
    { title: "Make it public, with a rate limit", text: "Public flows answer without an API key. A rate limit caps messages per caller." },
    { title: "Limit it to your sites", text: "Allowed domains stops other websites from embedding your chat." },
    { title: "Starter prompts and feedback", text: "Suggest first questions, and let people rate each answer with a thumb up or down." },
    { title: "Brand the chat widget", text: "Title, welcome message, placeholder and colour, used by the widget and the chatbot page." },
    { title: "Save the configuration", text: "Changes apply at once to the API, the widget and the chatbot page." },
    { title: "Use it in your app", text: "Copy-ready code for cURL, JavaScript, Python, the TypeScript SDK, the embed widget and MCP." },
    { title: "Open the public chatbot page", text: "A public flow gets its own page you can share as a link." },
    { title: "Chat like a customer", text: "Starter prompts, the branded welcome, and an answer from your flow." },
    { title: "Rate the answer", text: "Feedback is saved with the message, so you can review it in Conversations." },
  ],
};

export async function runCh3(options = {}) {
  return chapter({ ...CH3, ...options }, async (d) => {
    const { page } = d;
    await page.goto(`${APP}/api/auth/me`);
    const { body } = await api(page, "/api/flows");
    const flow = body.flows.find((item) => item.name === "Order help desk");
    // A clean start: no earlier configuration.
    await api(page, `/api/flows/${flow.id}/config`, { method: "PUT", body: JSON.stringify({}) });
    await page.goto(`${APP}/?flowId=${flow.id}`);
    await page.getByRole("button", { name: "Configuration" }).waitFor();
    await d.sleep(2500);
    await d.begin();

    const dialog = page.getByRole("dialog");
    const row = (title) => dialog.locator("div.rounded-lg.border").filter({ has: page.getByText(title, { exact: true }) }).first();

    await d.step(1000);
    await d.click(page.getByRole("button", { name: "Configuration" }), { pause: 2000 });
    await d.shot("config", { mark: [page.getByRole("tab", { name: "Security" })] });

    await d.step(1000);
    await d.click(row("Make public").getByRole("switch"), { pause: 700 });
    await d.click(row("Rate limit").getByRole("switch"), { pause: 700 });
    await d.type(page.locator("#config-limit"), "30");
    await d.type(page.locator("#config-limit-message"), "You're sending messages quickly. Please wait a minute.", { delay: 18 });
    await d.shot("public", { mark: [row("Make public"), row("Rate limit")] });

    await d.step(1000);
    await d.type(page.locator("#config-domains"), "shop.acme-store.com");
    await d.shot("domains", { mark: [page.locator("#config-domains")] });

    await d.step(1000);
    await d.click(dialog.getByRole("tab", { name: "Chat" }), { pause: 900 });
    await d.click(dialog.getByRole("button", { name: "Add prompt" }), { pause: 400 });
    await d.type(page.locator(`input[aria-label="Starter prompt 1"]`), "I'd like a refund", { delay: 45 });
    await d.click(dialog.getByRole("button", { name: "Add prompt" }), { pause: 400 });
    await d.type(page.locator(`input[aria-label="Starter prompt 2"]`), "Where is my order?", { delay: 45 });
    await d.click(row("Chat feedback").getByRole("switch"), { pause: 700 });
    await d.shot("chat-options", { mark: [page.locator(`input[aria-label="Starter prompt 1"]`), page.locator(`input[aria-label="Starter prompt 2"]`), row("Chat feedback")] });

    await d.step(1000);
    await d.type(page.locator("#chatbot-title"), "Acme order help");
    await d.type(page.locator("#chatbot-welcome"), "Hi! I can help with refunds and order questions.", { delay: 22 });
    await d.type(page.locator("#chatbot-placeholder"), "Ask about your order");
    await d.type(page.locator("#chatbot-color"), "#0f766e");
    await d.shot("widget", { mark: [page.locator("#chatbot-title"), page.locator("#chatbot-welcome"), page.locator("#chatbot-color")] });

    await d.step(1000);
    await d.click(dialog.getByRole("button", { name: "Save configuration" }), { pause: 1500 });
    await dialog.getByText("Saved", { exact: true }).waitFor();
    await d.shot("saved", { mark: [dialog.getByRole("button", { name: "Save configuration" })] });

    await d.step(1000);
    await d.click(dialog.getByRole("tab", { name: "Use in your app" }), { pause: 1500 });
    await d.shot("code-curl", { mark: [dialog.locator("pre")] });
    await d.click(dialog.getByRole("button", { name: "JavaScript" }), { pause: 1300 });
    await d.click(dialog.getByRole("button", { name: "Embed widget" }), { pause: 1600 });
    await d.shot("code-embed", { mark: [dialog.getByRole("button", { name: "Embed widget" }), dialog.locator("pre")] });
    await d.click(dialog.getByRole("button", { name: "MCP server" }), { pause: 1300 });

    await d.step(1000);
    await d.click(dialog.getByRole("tab", { name: "Chat" }), { pause: 900 });
    const link = dialog.getByRole("link", { name: /\/chatbot\// });
    await d.move(link);
    await d.shot("public-link", { mark: [link] });
    await d.sleep(600);
    await page.goto(`${APP}/chatbot/${flow.id}`);
    await d.sleep(3500);

    await d.step(1200);
    await d.shot("chatbot-page");
    await d.click(page.getByRole("button", { name: "I'd like a refund" }).first(), { pause: 600 });
    await page.getByText("Refunds go back to your card", { exact: false }).first().waitFor();
    await d.sleep(2200);
    const input = page.getByPlaceholder("Ask about your order");
    await d.type(input, "Where is my order #1042?");
    await page.keyboard.press("Enter");
    await page.getByText("An agent will get back to you", { exact: false }).first().waitFor();
    await d.sleep(2200);
    await d.shot("chatbot-chat", { mark: [input] });

    await d.step(1000);
    const up = page.getByRole("button", { name: /helpful|thumbs up|good/i }).last();
    await d.click(up, { pause: 1500 });
    await d.shot("feedback", { mark: [up] });
  });
}

if (process.argv[1].endsWith("ch3.mjs")) await runCh3({ record: process.argv.includes("--record") });
