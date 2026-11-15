// Renders the title cards (1440x900 PNG) for each chapter and for the full tour.
import fs from "node:fs";
import { chromium } from "./login.mjs";
import { CH1 } from "./ch1.mjs";
import { CH2 } from "./ch2.mjs";
import { CH3 } from "./ch3.mjs";
import { CH4 } from "./ch4.mjs";
import { CH5 } from "./ch5.mjs";
import { CH6 } from "./ch6.mjs";

export const CHAPTERS = [CH1, CH2, CH3, CH4, CH5, CH6];

const LOGO = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#5b4ad8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>`;

const card = ({ eyebrow, title, subtitle, pill }) => `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:1440px;height:900px;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;
    background:radial-gradient(1200px 700px at 85% 110%,rgba(129,140,248,.55),transparent 60%),linear-gradient(135deg,#2a2468 0%,#4338ca 55%,#6d5bf0 100%);
    display:flex;align-items:center;justify-content:center;text-align:center}
  .brand{display:inline-flex;align-items:center;gap:14px;font-size:27px;font-weight:700;letter-spacing:-.01em}
  .mark{width:52px;height:52px;border-radius:14px;background:#fff;display:grid;place-items:center;box-shadow:0 8px 24px rgba(0,0,0,.18)}
  .eyebrow{margin-top:44px;font-size:15px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:#c7c2ff}
  h1{margin-top:14px;font-size:64px;line-height:1.08;font-weight:800;letter-spacing:-.025em}
  .sub{margin:22px auto 0;max-width:900px;font-size:25px;line-height:1.45;color:#e7e5ff}
  .pill{display:inline-block;margin-top:44px;padding:14px 26px;border-radius:999px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.22);font-size:19px;color:#f1f0ff}
</style></head><body><div>
  <div class="brand"><span class="mark">${LOGO}</span>Agent Creator</div>
  <div class="eyebrow">${eyebrow}</div>
  <h1>${title}</h1>
  <p class="sub">${subtitle}</p>
  <div class="pill">${pill}</div>
</div></body></html>`;

const PILL = "Try it yourself: agent-creator-flow.vercel.app → Sign in → Create account";

export async function renderTitleCards() {
  fs.mkdirSync(new URL("./cards", import.meta.url), { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const cards = [
    { file: "cards/intro.png", eyebrow: "Product tour · 6 chapters", title: "Build, ship and improve AI agents", subtitle: "A visual builder for agent flows: connect steps on a canvas, share them as a chat widget or API, and measure how well they answer.", pill: PILL },
    { file: "cards/outro.png", eyebrow: "That's the tour", title: "Your turn", subtitle: "Create a free workspace and build your first flow in a few minutes. The usage guide (PDF) walks through every task step by step.", pill: "agent-creator-flow.vercel.app" },
    ...CHAPTERS.map((chapter, index) => ({ file: `cards/${chapter.slug}.png`, eyebrow: `Chapter ${index + 1} of ${CHAPTERS.length}`, title: chapter.title, subtitle: chapter.subtitle, pill: PILL })),
  ];
  for (const item of cards) {
    await page.setContent(card(item));
    await page.waitForTimeout(150);
    await page.screenshot({ path: new URL(`./${item.file}`, import.meta.url).pathname });
  }
  await browser.close();
  return cards.map((item) => item.file);
}

if (process.argv[1].endsWith("titlecards.mjs")) console.log(await renderTitleCards());
