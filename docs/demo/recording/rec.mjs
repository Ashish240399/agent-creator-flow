// Recording helpers for the Agent Creator demo: a signed-in browser that records video, a caption bar, a visible
// cursor that glides to each control, and clean screenshots (without the overlay) for the usage guide.

import fs from "node:fs";
import path from "node:path";
import { chromium, signedInContext, APP, api } from "./login.mjs";

export { APP, api };
export const VIEWPORT = { width: 1440, height: 900 };
const OUT = path.dirname(new URL(import.meta.url).pathname);

const OVERLAY = () => {
  const install = () => {
    if (document.getElementById("__demo-cursor")) return;
    const style = document.createElement("style");
    style.textContent = `
      #__demo-cursor{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);transition:none}
      #__demo-cursor svg{filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
      #__demo-ring{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid rgba(99,82,224,.85);z-index:2147483646;pointer-events:none;opacity:0;transform:scale(.4)}
      #__demo-ring.on{animation:__ring .45s ease-out}
      @keyframes __ring{0%{opacity:1;transform:scale(.4)}100%{opacity:0;transform:scale(1.6)}}
      #__demo-caption{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);width:min(860px,calc(100vw - 48px));z-index:2147483645;pointer-events:none;
        background:rgba(20,18,38,.93);color:#fff;border-radius:14px;padding:16px 22px 17px;box-shadow:0 12px 40px rgba(0,0,0,.28);font-family:Inter,ui-sans-serif,system-ui,sans-serif;opacity:0;transition:opacity .25s}
      #__demo-caption.on{opacity:1}
      #__demo-caption .k{font-size:11px;letter-spacing:.14em;font-weight:600;color:#b4abff;text-transform:uppercase}
      #__demo-caption .t{font-size:21px;font-weight:700;margin-top:5px;letter-spacing:-.01em}
      #__demo-caption .d{font-size:14.5px;line-height:1.45;margin-top:4px;color:#e4e2f3}`;
    document.documentElement.appendChild(style);
    const cursor = document.createElement("div");
    cursor.id = "__demo-cursor";
    cursor.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2.5 L4 19.5 L8.6 15.4 L11.6 22 L14.6 20.7 L11.7 14.2 L18 14.2 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const ring = document.createElement("div");
    ring.id = "__demo-ring";
    const caption = document.createElement("div");
    caption.id = "__demo-caption";
    caption.innerHTML = '<div class="k"></div><div class="t"></div><div class="d"></div>';
    document.documentElement.append(cursor, ring, caption);
    const saved = JSON.parse(sessionStorage.getItem("__demo") || "null");
    if (saved) { window.__demoCaption(saved.k, saved.t, saved.d, true); window.__demoMove(saved.x, saved.y); }
  };
  window.__demoMove = (x, y) => {
    const cursor = document.getElementById("__demo-cursor");
    if (cursor) cursor.style.transform = `translate(${x - 4}px, ${y - 2}px)`;
    const saved = JSON.parse(sessionStorage.getItem("__demo") || "{}");
    sessionStorage.setItem("__demo", JSON.stringify({ ...saved, x, y }));
  };
  window.__demoCaption = (k, t, d, instant) => {
    const caption = document.getElementById("__demo-caption");
    if (!caption) return;
    caption.querySelector(".k").textContent = k;
    caption.querySelector(".t").textContent = t;
    caption.querySelector(".d").textContent = d;
    caption.classList.toggle("on", Boolean(t));
    if (instant) { caption.style.transition = "none"; requestAnimationFrame(() => { caption.style.transition = ""; }); }
    const saved = JSON.parse(sessionStorage.getItem("__demo") || "{}");
    sessionStorage.setItem("__demo", JSON.stringify({ ...saved, k, t, d }));
  };
  window.__demoRing = (x, y) => {
    const ring = document.getElementById("__demo-ring");
    if (!ring) return;
    ring.style.left = `${x}px`; ring.style.top = `${y}px`;
    ring.classList.remove("on"); void ring.offsetWidth; ring.classList.add("on");
  };
  document.addEventListener("mousemove", (event) => window.__demoMove(event.clientX, event.clientY), true);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install); else install();
};

const HIDE_OVERLAY = "#__demo-cursor,#__demo-ring,#__demo-caption{display:none!important}";

let storage;
async function storageState(browser) {
  if (storage) return storage;
  // Reuse the saved session: signing in again on every run would trip the app's sign-in rate limit.
  const file = path.join(OUT, ".session.json");
  if (fs.existsSync(file)) { storage = JSON.parse(fs.readFileSync(file, "utf8")); return storage; }
  const ctx = await signedInContext(browser);
  storage = await ctx.storageState();
  fs.writeFileSync(file, JSON.stringify(storage));
  await ctx.close();
  return storage;
}

/**
 * Runs one chapter. `steps` are the captions, in order; each `d.step()` shows the next one.
 * Returns { video, offsetMs, shots }.
 */
export async function chapter(config, body) {
  const { slug, label, steps, record = true, signedIn = true, saveSession = false } = config;
  const browser = await chromium.launch();
  const state = signedIn ? await storageState(browser) : undefined;
  const videoDir = path.join(OUT, "rec", slug);
  fs.rmSync(videoDir, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: VIEWPORT, ...(state ? { storageState: state } : {}), ...(record ? { recordVideo: { dir: videoDir, size: VIEWPORT } } : {}) });
  await ctx.addInitScript(OVERLAY);
  const started = Date.now();
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  let mouse = { x: 720, y: 450 };
  let index = -1;
  let offsetMs = 0;
  const shots = [];
  fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });

  const sleep = (ms) => page.waitForTimeout(ms);
  const glide = async (x, y, ms = 650) => {
    const distance = Math.hypot(x - mouse.x, y - mouse.y);
    const count = Math.max(8, Math.min(40, Math.round(distance / 18)));
    await page.mouse.move(x, y, { steps: count });
    mouse = { x, y };
    await page.evaluate(([cx, cy]) => window.__demoMove?.(cx, cy), [x, y]).catch(() => undefined);
    await sleep(Math.max(120, ms - count * 8));
  };
  const centre = async (locator) => {
    await locator.waitFor({ state: "visible" });
    await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    const box = await locator.boundingBox();
    if (!box) throw new Error(`No box for ${locator}`);
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + Math.min(box.height / 2, 18)) };
  };

  const d = {
    page,
    sleep,
    /** Starts the video proper: everything before is trimmed off. */
    begin: async () => { await sleep(300); offsetMs = Date.now() - started; },
    step: async (pauseMs = 1700) => {
      index += 1;
      const item = steps[index];
      if (!item) throw new Error(`No caption for step ${index + 1} in ${slug}`);
      await page.evaluate(([k, t, dd]) => window.__demoCaption?.(k, t, dd), [`${label} · Step ${index + 1} of ${steps.length}`, item.title, item.text]);
      await sleep(pauseMs);
    },
    hideCaption: async () => { await page.evaluate(() => window.__demoCaption?.("", "", "")); },
    move: async (locator) => { const p = await centre(locator); await glide(p.x, p.y); },
    click: async (locator, { pause = 500, position } = {}) => {
      let p;
      if (position) {
        const box = await locator.boundingBox();
        p = { x: Math.round(box.x + position.x), y: Math.round(box.y + position.y) };
      } else p = await centre(locator);
      await glide(p.x, p.y);
      await page.evaluate(([x, y]) => window.__demoRing?.(x, y), [p.x, p.y]);
      await page.mouse.click(p.x, p.y);
      await sleep(pause);
    },
    type: async (locator, text, { clear = true, delay = 38, pause = 400 } = {}) => {
      await d.click(locator, { pause: 150 });
      // Select what is there and type over it: clearing first would set a number field to 0.
      if (clear) await locator.press("ControlOrMeta+a");
      await locator.pressSequentially(text, { delay });
      await sleep(pause);
    },
    /** Picks an option in one of the app's select menus. */
    choose: async (trigger, option) => {
      await d.click(trigger, { pause: 400 });
      await d.click(page.getByRole("option", { name: option }).first(), { pause: 400 });
    },
    drag: async (from, to, { steps: count = 30 } = {}) => {
      await glide(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: count });
      mouse = to;
      await page.evaluate(([x, y]) => window.__demoMove?.(x, y), [to.x, to.y]);
      await sleep(150);
      await page.mouse.up();
      await sleep(400);
    },
    centre,
    /**
     * A clean screenshot for the guide (no caption or cursor), with the boxes of the controls the step points at.
     */
    shot: async (id, { mark = [], title, text } = {}) => {
      const marks = [];
      for (const locator of mark) {
        const box = await locator.boundingBox().catch(() => null);
        if (box) marks.push({ x: box.x, y: box.y, w: box.width, h: box.height });
      }
      const file = `shots/${slug}-${id}.png`;
      await page.screenshot({ path: path.join(OUT, file), style: HIDE_OVERLAY });
      shots.push({ id, file, marks, title: title ?? steps[index]?.title, text: text ?? steps[index]?.text });
    },
  };

  try {
    await body(d);
    await d.hideCaption();
    await sleep(800);
  } catch (error) {
    await page.screenshot({ path: path.join(OUT, `fail-${slug}.png`), style: HIDE_OVERLAY }).catch(() => undefined);
    throw error;
  } finally {
    // After a recorded sign-up, later chapters continue as the new account.
    if (saveSession) { storage = await ctx.storageState(); fs.writeFileSync(path.join(OUT, ".session.json"), JSON.stringify(storage)); }
    const video = page.video();
    await ctx.close();
    await browser.close();
    const result = { slug, video: video ? await video.path() : null, offsetMs, shots, steps: index + 1, plannedSteps: steps.length };
    fs.mkdirSync(path.join(OUT, "meta"), { recursive: true });
    fs.writeFileSync(path.join(OUT, "meta", `${slug}.json`), JSON.stringify(result, null, 2));
    console.log(`${slug}: ${result.steps}/${steps.length} steps, ${shots.length} shots, video ${result.video}`);
  }
}
