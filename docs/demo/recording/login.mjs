import { createRequire } from "node:module"; const { chromium } = createRequire(import.meta.url)("playwright");
export const APP = process.env.DEMO_APP_URL ?? "https://agent-creator-flow.vercel.app";
// The rehearsal account: an existing account whose workspace the scripts may empty. Never your real one.
export const EMAIL = process.env.DEMO_EMAIL ?? "";
export const PASSWORD = process.env.DEMO_PASSWORD ?? "";
export async function signedInContext(browser, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await ctx.newPage();
  await page.goto(`${APP}/api/auth/me`);
  const result = await page.evaluate(async ([email, password]) => {
    const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
    return `${response.status} ${await response.text()}`;
  }, [EMAIL, PASSWORD]);
  if (!result.startsWith("200")) throw new Error(`login ${result}`);
  await page.close();
  return ctx;
}

/** Calls the app's API from inside the browser (the browser goes through the proxy). */
export async function api(page, path, init = {}) {
  return page.evaluate(async ([url, options]) => {
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers ?? {}) } });
    const text = await response.text();
    try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: response.status, body: text }; }
  }, [path, init]);
}
export { chromium };
