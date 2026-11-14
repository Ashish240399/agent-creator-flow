/**
 * A small Markdown parser for chat answers. Model output is untrusted, so this never produces
 * HTML: it returns a tree that the React chat and the embeddable widget turn into elements,
 * setting text and attributes only. Raw HTML in the input stays literal text.
 *
 * Supported: paragraphs (a single newline is a line break, as chat users expect), headings,
 * bold, italic, strikethrough, inline code, fenced code blocks, bullet and numbered lists
 * (nested by indentation), block quotes, tables, horizontal rules, links and bare URLs.
 * Links must be http, https or mailto; anything else is shown as its label only.
 *
 * This file is also compiled into public/agentstudio.js by scripts/build-widget-markdown.mjs,
 * so it must stay self-contained (no imports) and use plain constructs that compile to ES5.
 */

export type MarkdownInline =
  | { type: "text"; text: string }
  | { type: "strong"; children: MarkdownInline[] }
  | { type: "em"; children: MarkdownInline[] }
  | { type: "del"; children: MarkdownInline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: MarkdownInline[] }
  | { type: "br" };

export type MarkdownAlign = "left" | "center" | "right" | null;

export type MarkdownBlock =
  | { type: "paragraph"; children: MarkdownInline[] }
  | { type: "heading"; level: number; children: MarkdownInline[] }
  | { type: "code"; lang: string; text: string }
  | { type: "list"; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { type: "blockquote"; children: MarkdownBlock[] }
  | { type: "table"; align: MarkdownAlign[]; header: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | { type: "hr" };

/** Longer input is cut here and the rest shown as plain text, so a runaway answer cannot stall the page. */
export const MARKDOWN_MAX_LENGTH = 100000;
const MAX_DEPTH = 6;
/** How far ahead a closing marker or link bracket is looked for. Keeps inline parsing linear. */
const INLINE_SEARCH_WINDOW = 4000;

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HR = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+(.*)|[ \t]*)$/;
const TABLE_DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const BLANK = /^[ \t]*$/;

/** True for links that are safe to open from a chat answer. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^(https?:\/\/|mailto:)[^\s<>"]+$/i.test(href)) return href;
  return null;
}

export function parseMarkdown(input: string): MarkdownBlock[] {
  let text = String(input == null ? "" : input).replace(/\r\n?/g, "\n");
  let overflow = "";
  if (text.length > MARKDOWN_MAX_LENGTH) {
    overflow = text.slice(MARKDOWN_MAX_LENGTH);
    text = text.slice(0, MARKDOWN_MAX_LENGTH);
  }
  const blocks = parseBlocks(expandTabs(text).split("\n"), 0);
  if (overflow) blocks.push({ type: "paragraph", children: [{ type: "text", text: overflow }] });
  return blocks;
}

function expandTabs(text: string): string {
  return text.replace(/^[ \t]+/gm, function (lead) { return lead.replace(/\t/g, "    "); });
}

function indentOf(line: string): number {
  const match = /^ */.exec(line);
  return match ? match[0].length : 0;
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index];
  const next = lines[index + 1];
  if (next === undefined || line.indexOf("|") < 0 || !TABLE_DELIMITER.test(next)) return false;
  return splitRow(line).length === splitRow(next).length;
}

/** True when a line would start a block other than a paragraph, so it ends the paragraph above. */
function interruptsParagraph(lines: string[], index: number): boolean {
  const line = lines[index];
  if (FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line)) return true;
  const item = LIST_ITEM.exec(line);
  // A number only starts a list inside a paragraph when it is 1, so "2026. was busy" stays text.
  if (item && item[4] !== undefined && item[4] !== "" && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1)) return true;
  return isTableStart(lines, index);
}

function parseBlocks(lines: string[], depth: number): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (BLANK.test(line)) { i++; continue; }

    if (depth >= MAX_DEPTH) {
      const rest: string[] = [];
      while (i < lines.length) { rest.push(lines[i].trim()); i++; }
      blocks.push({ type: "paragraph", children: parseInline(rest.join("\n"), false) });
      break;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      const fenceIndent = indentOf(line);
      i++;
      while (i < lines.length) {
        const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
        if (closing && closing[1].charAt(0) === marker.charAt(0) && closing[1].length >= marker.length) { i++; break; }
        // An unclosed fence (an answer still streaming) runs to the end.
        let content = lines[i];
        const strip = Math.min(fenceIndent, indentOf(content));
        content = content.slice(strip);
        body.push(content);
        i++;
      }
      blocks.push({ type: "code", lang: fence[2].replace(/[^\w+#.-]/g, "").slice(0, 30), text: body.join("\n") });
      continue;
    }

    if (HR.test(line)) { blocks.push({ type: "hr" }); i++; continue; }

    const heading = HEADING.exec(line);
    if (heading) {
      const content = (heading[2] || "").replace(/[ \t]+#+$/, "").replace(/^#+$/, "");
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(content, false) });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const quote = QUOTE.exec(lines[i]);
        if (quote) { inner.push(quote[1]); i++; continue; }
        // Lazy continuation: plain text right after a quoted line belongs to the quote.
        if (!BLANK.test(lines[i]) && inner.length && !BLANK.test(inner[inner.length - 1]) && !interruptsParagraph(lines, i)) { inner.push(lines[i]); i++; continue; }
        break;
      }
      blocks.push({ type: "blockquote", children: parseBlocks(inner, depth + 1) });
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      i = parseList(lines, i, depth, blocks);
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = splitRow(line);
      const align: MarkdownAlign[] = [];
      const delimiters = splitRow(lines[i + 1]);
      for (let c = 0; c < delimiters.length; c++) {
        const cell = delimiters[c];
        const left = cell.charAt(0) === ":";
        const right = cell.charAt(cell.length - 1) === ":";
        align.push(left && right ? "center" : right ? "right" : left ? "left" : null);
      }
      i += 2;
      const rows: MarkdownInline[][][] = [];
      while (i < lines.length && !BLANK.test(lines[i]) && lines[i].indexOf("|") >= 0) {
        const cells = splitRow(lines[i]);
        const row: MarkdownInline[][] = [];
        for (let c = 0; c < header.length; c++) row.push(parseInline(cells[c] || "", false));
        rows.push(row);
        i++;
      }
      const headerCells: MarkdownInline[][] = [];
      for (let c = 0; c < header.length; c++) headerCells.push(parseInline(header[c], false));
      blocks.push({ type: "table", align: align, header: headerCells, rows: rows });
      continue;
    }

    const paragraph: string[] = [line.replace(/^ +/, "")];
    i++;
    while (i < lines.length && !BLANK.test(lines[i]) && !interruptsParagraph(lines, i)) {
      paragraph.push(lines[i].replace(/^ +/, ""));
      i++;
    }
    blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n"), false) });
  }
  return blocks;
}

function parseList(lines: string[], start: number, depth: number, blocks: MarkdownBlock[]): number {
  const first = LIST_ITEM.exec(lines[start]) as RegExpExecArray;
  const ordered = /\d/.test(first[2]);
  const bullet = first[2].charAt(first[2].length - 1);
  const baseIndent = first[1].length;
  const items: MarkdownBlock[][] = [];
  let i = start;
  while (i < lines.length) {
    const item = LIST_ITEM.exec(lines[i]);
    if (!item || item[1].length > baseIndent + 3 || /\d/.test(item[2]) !== ordered || item[2].charAt(item[2].length - 1) !== bullet) break;
    const markerWidth = item[1].length + item[2].length;
    const gap = item[3].length - (item[4] === undefined ? 0 : item[4].length);
    const contentIndent = markerWidth + (gap >= 1 && gap <= 4 && item[4] ? gap : 1);
    const body: string[] = [item[4] || ""];
    i++;
    while (i < lines.length) {
      const current = lines[i];
      if (BLANK.test(current)) {
        // A blank line keeps the item open only if more of the item follows, indented.
        let next = i + 1;
        while (next < lines.length && BLANK.test(lines[next])) next++;
        if (next < lines.length && indentOf(lines[next]) >= contentIndent) {
          for (let b = i; b < next; b++) body.push("");
          i = next;
          continue;
        }
        break;
      }
      if (indentOf(current) >= contentIndent) { body.push(current.slice(contentIndent)); i++; continue; }
      if (LIST_ITEM.test(current) || interruptsParagraph(lines, i)) break;
      // Lazy continuation of the item's paragraph.
      body.push(current.trim());
      i++;
    }
    items.push(parseBlocks(body, depth + 1));
    // Blank lines between items do not end the list.
    let next = i;
    while (next < lines.length && BLANK.test(lines[next])) next++;
    const following = next < lines.length ? LIST_ITEM.exec(lines[next]) : null;
    if (following && following[1].length <= baseIndent + 3 && /\d/.test(following[2]) === ordered && following[2].charAt(following[2].length - 1) === bullet) {
      i = next;
      continue;
    }
    break;
  }
  blocks.push({ type: "list", ordered: ordered, start: ordered ? Math.min(parseInt(first[2], 10), 999999999) : 1, items: items });
  return i;
}

/** Splits a table row on pipes, ignoring escaped ones and the optional outer pipes. */
function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.charAt(0) === "|") row = row.slice(1);
  if (row.charAt(row.length - 1) === "|" && row.charAt(row.length - 2) !== "\\") row = row.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < row.length; i++) {
    const ch = row.charAt(i);
    if (ch === "\\" && row.charAt(i + 1) === "|") { current += "|"; i++; continue; }
    if (ch === "|") { cells.push(current.trim()); current = ""; continue; }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

const PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
// The last character may be ")"; parseInline then drops a trailing ")" the URL did not open.
const BARE_URL = /^(https?:\/\/[^\s<>"]*[^\s<>".,:;!?'"\]*_~])/i;

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9]/.test(ch);
}

/** Inline parsing. `inLink` stops links nesting inside link labels. */
export function parseInline(text: string, inLink: boolean): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let buffer = "";
  const flush = function () { if (buffer) { out.push({ type: "text", text: buffer }); buffer = ""; } };
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);

    if (ch === "\\") {
      const next = text.charAt(i + 1);
      if (next === "\n") { flush(); out.push({ type: "br" }); i += 2; continue; }
      if (next && PUNCTUATION.indexOf(next) >= 0) { buffer += next; i += 2; continue; }
      buffer += ch; i++; continue;
    }

    if (ch === "\n") {
      buffer = buffer.replace(/ +$/, "");
      flush();
      out.push({ type: "br" });
      i++;
      while (text.charAt(i) === " ") i++;
      continue;
    }

    if (ch === "`") {
      let run = 1;
      while (text.charAt(i + run) === "`") run++;
      const fence = text.substr(i, run);
      let close = text.indexOf(fence, i + run);
      // The closing run must be exactly as long as the opening one.
      while (close >= 0 && text.charAt(close + run) === "`") {
        let skip = close;
        while (text.charAt(skip) === "`") skip++;
        close = text.indexOf(fence, skip);
      }
      if (close >= 0) {
        let code = text.slice(i + run, close).replace(/\n/g, " ");
        if (code.length > 2 && code.charAt(0) === " " && code.charAt(code.length - 1) === " " && code.trim()) code = code.slice(1, -1);
        flush();
        out.push({ type: "code", text: code });
        i = close + run;
        continue;
      }
      buffer += fence; i += run; continue;
    }

    if (ch === "[" && !inLink) {
      const link = readLink(text, i);
      if (link) {
        flush();
        const label = parseInline(link.label, true);
        const href = safeHref(link.href);
        if (href) out.push({ type: "link", href: href, children: label.length ? label : [{ type: "text", text: href }] });
        else for (let n = 0; n < label.length; n++) out.push(label[n]);
        i = link.end;
        continue;
      }
    }

    if (ch === "<" && !inLink) {
      const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(text.slice(i));
      if (auto) {
        const href = safeHref(auto[1]);
        if (href) { flush(); out.push({ type: "link", href: href, children: [{ type: "text", text: auto[1].replace(/^mailto:/i, "") }] }); i += auto[0].length; continue; }
      }
    }

    if ((ch === "h" || ch === "H") && !inLink && (i === 0 || !isWordChar(text.charAt(i - 1)))) {
      const bare = BARE_URL.exec(text.slice(i));
      if (bare) {
        let url = bare[1];
        // Keep a closing parenthesis only when the URL itself opened one, as in Wikipedia links.
        while (url.charAt(url.length - 1) === ")" && countChar(url, "(") < countChar(url, ")")) url = url.slice(0, -1);
        const href = safeHref(url);
        if (href) { flush(); out.push({ type: "link", href: href, children: [{ type: "text", text: url }] }); i += url.length; continue; }
      }
    }

    if (ch === "*" || ch === "_" || ch === "~") {
      const span = readEmphasis(text, i);
      if (span) {
        flush();
        out.push(span.node);
        i = span.end;
        continue;
      }
      let run = 1;
      while (text.charAt(i + run) === ch) run++;
      buffer += text.substr(i, run);
      i += run;
      continue;
    }

    buffer += ch;
    i++;
  }
  flush();
  return out;
}

function countChar(text: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text.charAt(i) === ch) count++;
  return count;
}

/** Reads [label](href "title") starting at `start`. Returns null when it is not a link. */
function readLink(text: string, start: number): { label: string; href: string; end: number } | null {
  let depth = 0;
  let i = start;
  const limit = Math.min(text.length, start + INLINE_SEARCH_WINDOW);
  for (; i < limit; i++) {
    const ch = text.charAt(i);
    if (ch === "\\") { i++; continue; }
    if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > 0) { i = close; continue; }
    }
    if (ch === "[") depth++;
    else if (ch === "]") { depth--; if (depth === 0) break; }
    else if (ch === "\n" && text.charAt(i + 1) === "\n") return null;
  }
  if (depth !== 0 || i >= limit || text.charAt(i + 1) !== "(") return null;
  const label = text.slice(start + 1, i);
  let j = i + 2;
  while (text.charAt(j) === " ") j++;
  let href = "";
  if (text.charAt(j) === "<") {
    const close = text.indexOf(">", j);
    if (close < 0) return null;
    href = text.slice(j + 1, close);
    j = close + 1;
  } else {
    let parens = 0;
    while (j < text.length) {
      const ch = text.charAt(j);
      if (ch === " " || ch === "\n") break;
      if (ch === "(") parens++;
      if (ch === ")") { if (parens === 0) break; parens--; }
      href += ch;
      j++;
    }
  }
  while (text.charAt(j) === " ") j++;
  const title = /^("[^"\n]*"|'[^'\n]*')\s*/.exec(text.slice(j));
  if (title) j += title[0].length;
  if (text.charAt(j) !== ")") return null;
  return { label: label, href: href, end: j + 1 };
}

/** Reads **strong**, *em*, ***both***, __strong__, _em_ or ~~strikethrough~~ at `start`. */
function readEmphasis(text: string, start: number): { node: MarkdownInline; end: number } | null {
  const ch = text.charAt(start);
  let run = 1;
  while (text.charAt(start + run) === ch) run++;
  if (ch === "~" && run !== 2) return null;
  if (run > 3) return null;
  const after = text.charAt(start + run);
  const before = start > 0 ? text.charAt(start - 1) : "";
  // An opener must touch the text it wraps; underscores may not sit inside words (snake_case).
  if (!after || /\s/.test(after)) return null;
  if (ch === "_" && before && isWordChar(before)) return null;

  // One pass over a bounded window: a closer is the same run of characters, not after a space,
  // outside code spans. Linear per opener, so long runs of stray markers cannot stall the parse.
  const limit = Math.min(text.length, start + run + INLINE_SEARCH_WINDOW);
  let ticks = 0;
  for (let pos = start + run; pos < limit; pos++) {
    const c = text.charAt(pos);
    if (c === "`") { ticks++; continue; }
    if (c === "\n" && text.charAt(pos + 1) === "\n") return null;
    if (c === "\\") { pos++; continue; }
    if (c !== ch) continue;
    let closeRun = 1;
    while (text.charAt(pos + closeRun) === ch) closeRun++;
    const closeAfter = text.charAt(pos + closeRun);
    if (closeRun === run && ticks % 2 === 0 && pos > start + run && !/\s/.test(text.charAt(pos - 1)) && !(ch === "_" && closeAfter && isWordChar(closeAfter))) {
      const inner = parseInline(text.slice(start + run, pos), false);
      const end = pos + run;
      if (ch === "~") return { node: { type: "del", children: inner }, end: end };
      if (run === 3) return { node: { type: "strong", children: [{ type: "em", children: inner }] }, end: end };
      return { node: { type: run === 2 ? "strong" : "em", children: inner }, end: end };
    }
    pos += closeRun - 1;
  }
  return null;
}

/** Plain text of an inline tree, for copy buttons and accessible labels. */
export function inlineText(nodes: MarkdownInline[]): string {
  let text = "";
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.type === "text" || node.type === "code") text += node.text;
    else if (node.type === "br") text += "\n";
    else text += inlineText(node.children);
  }
  return text;
}
