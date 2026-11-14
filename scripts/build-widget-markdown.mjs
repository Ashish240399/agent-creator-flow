#!/usr/bin/env node
// Copies the chat Markdown parser (src/lib/markdown.ts) into the embeddable widget
// (public/agentstudio.js), compiled to ES5 so the widget stays dependency-free and runs
// on older browsers. One parser, two renderers: the React chat and the widget.
//
//   node scripts/build-widget-markdown.mjs          rewrite the generated block
//   node scripts/build-widget-markdown.mjs --check  exit 1 if the block is stale (used by the tests)

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = resolve(root, "src/lib/markdown.ts");
const WIDGET = resolve(root, "public/agentstudio.js");
const BEGIN = "  // BEGIN GENERATED MARKDOWN PARSER";
const END = "  // END GENERATED MARKDOWN PARSER";

export function generatedBlock() {
  const source = readFileSync(SOURCE, "utf8");
  if (/^\s*import\s/m.test(source)) throw new Error("src/lib/markdown.ts must not import anything: it is copied into the widget");
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.ESNext, removeComments: true, newLine: ts.NewLineKind.LineFeed },
    reportDiagnostics: true,
  });
  if (diagnostics?.length) throw new Error(ts.formatDiagnostics(diagnostics, { getCanonicalFileName: (f) => f, getCurrentDirectory: () => root, getNewLine: () => "\n" }));
  const body = outputText
    .replace(/^export \{\};?\s*$/gm, "")
    .replace(/^export (function|var|const|let) /gm, "$1 ")
    .trim()
    .split("\n")
    .map((line) => (line ? `    ${line}` : ""))
    .join("\n");
  return [
    `${BEGIN} (scripts/build-widget-markdown.mjs, from src/lib/markdown.ts). Do not edit by hand.`,
    "  var markdown = (function () {",
    body,
    "    return { parseMarkdown: parseMarkdown, inlineText: inlineText };",
    "  })();",
    END,
  ].join("\n");
}

export function currentBlock(widget = readFileSync(WIDGET, "utf8")) {
  const start = widget.indexOf(BEGIN);
  const end = widget.indexOf(END);
  if (start < 0 || end < 0 || end < start) throw new Error(`public/agentstudio.js has no "${BEGIN.trim()}" ... "${END.trim()}" markers`);
  return { start, end: end + END.length, text: widget.slice(start, end + END.length) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const widget = readFileSync(WIDGET, "utf8");
  const block = currentBlock(widget);
  const fresh = generatedBlock();
  if (process.argv.includes("--check")) {
    if (block.text !== fresh) {
      console.error("public/agentstudio.js has a stale Markdown parser. Run: node scripts/build-widget-markdown.mjs");
      process.exit(1);
    }
    console.log("Widget Markdown parser is up to date.");
  } else {
    writeFileSync(WIDGET, widget.slice(0, block.start) + fresh + widget.slice(block.end));
    console.log(block.text === fresh ? "Widget Markdown parser already up to date." : "Updated the Markdown parser in public/agentstudio.js.");
  }
}
