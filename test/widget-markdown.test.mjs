import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { currentBlock, generatedBlock } from "../scripts/build-widget-markdown.mjs";
import { parseMarkdown } from "../src/lib/markdown.ts";

test("the widget carries the current Markdown parser (run scripts/build-widget-markdown.mjs if this fails)", () => {
  assert.equal(currentBlock().text, generatedBlock());
});

test("the widget's ES5 parser gives the same tree as the TypeScript one", () => {
  const block = currentBlock(readFileSync(new URL("../public/agentstudio.js", import.meta.url), "utf8")).text;
  const context = vm.createContext({});
  vm.runInContext(`${block}\nthis.markdown = markdown;`, context);
  const corpus = [
    "Hello **there**, *you* and `code`.",
    "# Title\n\nSome text\nwith a break.\n\n- one\n- two\n  - nested\n\n1. first\n2. second",
    "```ts\nconst a: number = 1;\n```",
    "> quote with [a link](https://example.com)\n\n---\n\n| a | b |\n|:-|-:|\n| 1 | 2 |",
    "[bad](javascript:alert(1)) <https://ok.example> https://bare.example/path.",
    "snake_case and 2 * 3 and ~~old~~ ***both***",
    "*a ".repeat(300),
  ];
  for (const input of corpus) {
    // JSON round trip: objects from another VM context have a different prototype.
    assert.deepEqual(JSON.parse(JSON.stringify(context.markdown.parseMarkdown(input))), parseMarkdown(input), input.slice(0, 40));
  }
});

test("the widget never feeds model text to innerHTML", () => {
  const widget = readFileSync(new URL("../public/agentstudio.js", import.meta.url), "utf8");
  for (const line of widget.split("\n")) {
    if (!/innerHTML\s*=/.test(line)) continue;
    // The only innerHTML writes are the widget's own fixed SVG icons.
    assert.match(line, /innerHTML\s*=\s*(busy \? )?ICONS\.|innerHTML = next \? ICONS\./, line.trim());
  }
});
