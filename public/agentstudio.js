/*!
 * agentstudio widget for Agent Creator. No dependencies.
 *
 *   <script src="https://YOUR-APP/agentstudio.js" defer></script>
 *   <agentstudio-chatbot flow-id="FLOW_ID"></agentstudio-chatbot>
 *
 * or
 *
 *   <script src="https://YOUR-APP/agentstudio.js"></script>
 *   <script>AgentStudio.init({ flowId: "FLOW_ID", mode: "popup", theme: { primaryColor: "#4f46e5" } });</script>
 *
 * Options (attributes in kebab-case, or keys of the init object):
 *   flowId (required), apiHost (defaults to the host serving this script), apiKey (only for key-protected flows;
 *   a page cannot keep it secret, so prefer Allowed domains), mode ("popup" or "full"), theme { primaryColor,
 *   title, welcomeMessage, placeholder, colorScheme: "auto" | "light" | "dark", position: "right" | "left" },
 *   starterPrompts, overrideConfig, target (element or selector for full mode).
 */
(function () {
  "use strict";
  if (typeof window === "undefined" || window.AgentStudio) return;

  var currentScript = document.currentScript;
  var scriptHost = currentScript && currentScript.src ? new URL(currentScript.src, location.href).origin : location.origin;
  var TAG = "agentstudio-chatbot";
  var MAX_STORED_MESSAGES = 60;

  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }
  function storageSet(key, value) {
    try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value); } catch (error) { /* storage blocked */ }
  }
  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === undefined || value === null || value === false) return;
        if (key === "text") node.textContent = value;
        else if (key === "class") node.className = value;
        else if (key.indexOf("on") === 0) node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value === true ? "" : String(value));
      });
    }
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }
  function validColor(value) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : "";
  }
  function httpsUrl(value) {
    if (typeof value !== "string" || value.indexOf("https://") !== 0) return "";
    try { return new URL(value).protocol === "https:" ? value : ""; } catch (error) { return ""; }
  }

  // BEGIN GENERATED MARKDOWN PARSER (scripts/build-widget-markdown.mjs, from src/lib/markdown.ts). Do not edit by hand.
  var markdown = (function () {
    var MARKDOWN_MAX_LENGTH = 100000;
    var MAX_DEPTH = 6;
    var INLINE_SEARCH_WINDOW = 4000;
    var FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
    var HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
    var HR = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
    var QUOTE = /^ {0,3}> ?(.*)$/;
    var LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+(.*)|[ \t]*)$/;
    var TABLE_DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
    var BLANK = /^[ \t]*$/;
    function safeHref(raw) {
        var href = raw.trim();
        if (/^(https?:\/\/|mailto:)[^\s<>"]+$/i.test(href))
            return href;
        return null;
    }
    function parseMarkdown(input) {
        var text = String(input == null ? "" : input).replace(/\r\n?/g, "\n");
        var overflow = "";
        if (text.length > MARKDOWN_MAX_LENGTH) {
            overflow = text.slice(MARKDOWN_MAX_LENGTH);
            text = text.slice(0, MARKDOWN_MAX_LENGTH);
        }
        var blocks = parseBlocks(expandTabs(text).split("\n"), 0);
        if (overflow)
            blocks.push({ type: "paragraph", children: [{ type: "text", text: overflow }] });
        return blocks;
    }
    function expandTabs(text) {
        return text.replace(/^[ \t]+/gm, function (lead) { return lead.replace(/\t/g, "    "); });
    }
    function indentOf(line) {
        var match = /^ */.exec(line);
        return match ? match[0].length : 0;
    }
    function isTableStart(lines, index) {
        var line = lines[index];
        var next = lines[index + 1];
        if (next === undefined || line.indexOf("|") < 0 || !TABLE_DELIMITER.test(next))
            return false;
        return splitRow(line).length === splitRow(next).length;
    }
    function interruptsParagraph(lines, index) {
        var line = lines[index];
        if (FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line))
            return true;
        var item = LIST_ITEM.exec(line);
        if (item && item[4] !== undefined && item[4] !== "" && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1))
            return true;
        return isTableStart(lines, index);
    }
    function parseBlocks(lines, depth) {
        var blocks = [];
        var i = 0;
        while (i < lines.length) {
            var line = lines[i];
            if (BLANK.test(line)) {
                i++;
                continue;
            }
            if (depth >= MAX_DEPTH) {
                var rest = [];
                while (i < lines.length) {
                    rest.push(lines[i].trim());
                    i++;
                }
                blocks.push({ type: "paragraph", children: parseInline(rest.join("\n"), false) });
                break;
            }
            var fence = FENCE.exec(line);
            if (fence) {
                var marker = fence[1];
                var body = [];
                var fenceIndent = indentOf(line);
                i++;
                while (i < lines.length) {
                    var closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
                    if (closing && closing[1].charAt(0) === marker.charAt(0) && closing[1].length >= marker.length) {
                        i++;
                        break;
                    }
                    var content = lines[i];
                    var strip = Math.min(fenceIndent, indentOf(content));
                    content = content.slice(strip);
                    body.push(content);
                    i++;
                }
                blocks.push({ type: "code", lang: fence[2].replace(/[^\w+#.-]/g, "").slice(0, 30), text: body.join("\n") });
                continue;
            }
            if (HR.test(line)) {
                blocks.push({ type: "hr" });
                i++;
                continue;
            }
            var heading = HEADING.exec(line);
            if (heading) {
                var content = (heading[2] || "").replace(/[ \t]+#+$/, "").replace(/^#+$/, "");
                blocks.push({ type: "heading", level: heading[1].length, children: parseInline(content, false) });
                i++;
                continue;
            }
            if (QUOTE.test(line)) {
                var inner = [];
                while (i < lines.length) {
                    var quote = QUOTE.exec(lines[i]);
                    if (quote) {
                        inner.push(quote[1]);
                        i++;
                        continue;
                    }
                    if (!BLANK.test(lines[i]) && inner.length && !BLANK.test(inner[inner.length - 1]) && !interruptsParagraph(lines, i)) {
                        inner.push(lines[i]);
                        i++;
                        continue;
                    }
                    break;
                }
                blocks.push({ type: "blockquote", children: parseBlocks(inner, depth + 1) });
                continue;
            }
            var item = LIST_ITEM.exec(line);
            if (item) {
                i = parseList(lines, i, depth, blocks);
                continue;
            }
            if (isTableStart(lines, i)) {
                var header = splitRow(line);
                var align = [];
                var delimiters = splitRow(lines[i + 1]);
                for (var c = 0; c < delimiters.length; c++) {
                    var cell = delimiters[c];
                    var left = cell.charAt(0) === ":";
                    var right = cell.charAt(cell.length - 1) === ":";
                    align.push(left && right ? "center" : right ? "right" : left ? "left" : null);
                }
                i += 2;
                var rows = [];
                while (i < lines.length && !BLANK.test(lines[i]) && lines[i].indexOf("|") >= 0) {
                    var cells = splitRow(lines[i]);
                    var row = [];
                    for (var c = 0; c < header.length; c++)
                        row.push(parseInline(cells[c] || "", false));
                    rows.push(row);
                    i++;
                }
                var headerCells = [];
                for (var c = 0; c < header.length; c++)
                    headerCells.push(parseInline(header[c], false));
                blocks.push({ type: "table", align: align, header: headerCells, rows: rows });
                continue;
            }
            var paragraph = [line.replace(/^ +/, "")];
            i++;
            while (i < lines.length && !BLANK.test(lines[i]) && !interruptsParagraph(lines, i)) {
                paragraph.push(lines[i].replace(/^ +/, ""));
                i++;
            }
            blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n"), false) });
        }
        return blocks;
    }
    function parseList(lines, start, depth, blocks) {
        var first = LIST_ITEM.exec(lines[start]);
        var ordered = /\d/.test(first[2]);
        var bullet = first[2].charAt(first[2].length - 1);
        var baseIndent = first[1].length;
        var items = [];
        var i = start;
        while (i < lines.length) {
            var item = LIST_ITEM.exec(lines[i]);
            if (!item || item[1].length > baseIndent + 3 || /\d/.test(item[2]) !== ordered || item[2].charAt(item[2].length - 1) !== bullet)
                break;
            var markerWidth = item[1].length + item[2].length;
            var gap = item[3].length - (item[4] === undefined ? 0 : item[4].length);
            var contentIndent = markerWidth + (gap >= 1 && gap <= 4 && item[4] ? gap : 1);
            var body = [item[4] || ""];
            i++;
            while (i < lines.length) {
                var current = lines[i];
                if (BLANK.test(current)) {
                    var next_1 = i + 1;
                    while (next_1 < lines.length && BLANK.test(lines[next_1]))
                        next_1++;
                    if (next_1 < lines.length && indentOf(lines[next_1]) >= contentIndent) {
                        for (var b = i; b < next_1; b++)
                            body.push("");
                        i = next_1;
                        continue;
                    }
                    break;
                }
                if (indentOf(current) >= contentIndent) {
                    body.push(current.slice(contentIndent));
                    i++;
                    continue;
                }
                if (LIST_ITEM.test(current) || interruptsParagraph(lines, i))
                    break;
                body.push(current.trim());
                i++;
            }
            items.push(parseBlocks(body, depth + 1));
            var next = i;
            while (next < lines.length && BLANK.test(lines[next]))
                next++;
            var following = next < lines.length ? LIST_ITEM.exec(lines[next]) : null;
            if (following && following[1].length <= baseIndent + 3 && /\d/.test(following[2]) === ordered && following[2].charAt(following[2].length - 1) === bullet) {
                i = next;
                continue;
            }
            break;
        }
        blocks.push({ type: "list", ordered: ordered, start: ordered ? Math.min(parseInt(first[2], 10), 999999999) : 1, items: items });
        return i;
    }
    function splitRow(line) {
        var row = line.trim();
        if (row.charAt(0) === "|")
            row = row.slice(1);
        if (row.charAt(row.length - 1) === "|" && row.charAt(row.length - 2) !== "\\")
            row = row.slice(0, -1);
        var cells = [];
        var current = "";
        for (var i = 0; i < row.length; i++) {
            var ch = row.charAt(i);
            if (ch === "\\" && row.charAt(i + 1) === "|") {
                current += "|";
                i++;
                continue;
            }
            if (ch === "|") {
                cells.push(current.trim());
                current = "";
                continue;
            }
            current += ch;
        }
        cells.push(current.trim());
        return cells;
    }
    var PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
    var BARE_URL = /^(https?:\/\/[^\s<>"]*[^\s<>".,:;!?'"\]*_~])/i;
    function isWordChar(ch) {
        return /[A-Za-z0-9]/.test(ch);
    }
    function parseInline(text, inLink) {
        var out = [];
        var buffer = "";
        var flush = function () { if (buffer) {
            out.push({ type: "text", text: buffer });
            buffer = "";
        } };
        var i = 0;
        while (i < text.length) {
            var ch = text.charAt(i);
            if (ch === "\\") {
                var next = text.charAt(i + 1);
                if (next === "\n") {
                    flush();
                    out.push({ type: "br" });
                    i += 2;
                    continue;
                }
                if (next && PUNCTUATION.indexOf(next) >= 0) {
                    buffer += next;
                    i += 2;
                    continue;
                }
                buffer += ch;
                i++;
                continue;
            }
            if (ch === "\n") {
                buffer = buffer.replace(/ +$/, "");
                flush();
                out.push({ type: "br" });
                i++;
                while (text.charAt(i) === " ")
                    i++;
                continue;
            }
            if (ch === "`") {
                var run = 1;
                while (text.charAt(i + run) === "`")
                    run++;
                var fence = text.substr(i, run);
                var close = text.indexOf(fence, i + run);
                while (close >= 0 && text.charAt(close + run) === "`") {
                    var skip = close;
                    while (text.charAt(skip) === "`")
                        skip++;
                    close = text.indexOf(fence, skip);
                }
                if (close >= 0) {
                    var code = text.slice(i + run, close).replace(/\n/g, " ");
                    if (code.length > 2 && code.charAt(0) === " " && code.charAt(code.length - 1) === " " && code.trim())
                        code = code.slice(1, -1);
                    flush();
                    out.push({ type: "code", text: code });
                    i = close + run;
                    continue;
                }
                buffer += fence;
                i += run;
                continue;
            }
            if (ch === "[" && !inLink) {
                var link = readLink(text, i);
                if (link) {
                    flush();
                    var label = parseInline(link.label, true);
                    var href = safeHref(link.href);
                    if (href)
                        out.push({ type: "link", href: href, children: label.length ? label : [{ type: "text", text: href }] });
                    else
                        for (var n = 0; n < label.length; n++)
                            out.push(label[n]);
                    i = link.end;
                    continue;
                }
            }
            if (ch === "<" && !inLink) {
                var auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(text.slice(i));
                if (auto) {
                    var href = safeHref(auto[1]);
                    if (href) {
                        flush();
                        out.push({ type: "link", href: href, children: [{ type: "text", text: auto[1].replace(/^mailto:/i, "") }] });
                        i += auto[0].length;
                        continue;
                    }
                }
            }
            if ((ch === "h" || ch === "H") && !inLink && (i === 0 || !isWordChar(text.charAt(i - 1)))) {
                var bare = BARE_URL.exec(text.slice(i));
                if (bare) {
                    var url = bare[1];
                    while (url.charAt(url.length - 1) === ")" && countChar(url, "(") < countChar(url, ")"))
                        url = url.slice(0, -1);
                    var href = safeHref(url);
                    if (href) {
                        flush();
                        out.push({ type: "link", href: href, children: [{ type: "text", text: url }] });
                        i += url.length;
                        continue;
                    }
                }
            }
            if (ch === "*" || ch === "_" || ch === "~") {
                var span = readEmphasis(text, i);
                if (span) {
                    flush();
                    out.push(span.node);
                    i = span.end;
                    continue;
                }
                var run = 1;
                while (text.charAt(i + run) === ch)
                    run++;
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
    function countChar(text, ch) {
        var count = 0;
        for (var i = 0; i < text.length; i++)
            if (text.charAt(i) === ch)
                count++;
        return count;
    }
    function readLink(text, start) {
        var depth = 0;
        var i = start;
        var limit = Math.min(text.length, start + INLINE_SEARCH_WINDOW);
        for (; i < limit; i++) {
            var ch = text.charAt(i);
            if (ch === "\\") {
                i++;
                continue;
            }
            if (ch === "`") {
                var close = text.indexOf("`", i + 1);
                if (close > 0) {
                    i = close;
                    continue;
                }
            }
            if (ch === "[")
                depth++;
            else if (ch === "]") {
                depth--;
                if (depth === 0)
                    break;
            }
            else if (ch === "\n" && text.charAt(i + 1) === "\n")
                return null;
        }
        if (depth !== 0 || i >= limit || text.charAt(i + 1) !== "(")
            return null;
        var label = text.slice(start + 1, i);
        var j = i + 2;
        while (text.charAt(j) === " ")
            j++;
        var href = "";
        if (text.charAt(j) === "<") {
            var close = text.indexOf(">", j);
            if (close < 0)
                return null;
            href = text.slice(j + 1, close);
            j = close + 1;
        }
        else {
            var parens = 0;
            while (j < text.length) {
                var ch = text.charAt(j);
                if (ch === " " || ch === "\n")
                    break;
                if (ch === "(")
                    parens++;
                if (ch === ")") {
                    if (parens === 0)
                        break;
                    parens--;
                }
                href += ch;
                j++;
            }
        }
        while (text.charAt(j) === " ")
            j++;
        var title = /^("[^"\n]*"|'[^'\n]*')\s*/.exec(text.slice(j));
        if (title)
            j += title[0].length;
        if (text.charAt(j) !== ")")
            return null;
        return { label: label, href: href, end: j + 1 };
    }
    function readEmphasis(text, start) {
        var ch = text.charAt(start);
        var run = 1;
        while (text.charAt(start + run) === ch)
            run++;
        if (ch === "~" && run !== 2)
            return null;
        if (run > 3)
            return null;
        var after = text.charAt(start + run);
        var before = start > 0 ? text.charAt(start - 1) : "";
        if (!after || /\s/.test(after))
            return null;
        if (ch === "_" && before && isWordChar(before))
            return null;
        var limit = Math.min(text.length, start + run + INLINE_SEARCH_WINDOW);
        var ticks = 0;
        for (var pos = start + run; pos < limit; pos++) {
            var c = text.charAt(pos);
            if (c === "`") {
                ticks++;
                continue;
            }
            if (c === "\n" && text.charAt(pos + 1) === "\n")
                return null;
            if (c === "\\") {
                pos++;
                continue;
            }
            if (c !== ch)
                continue;
            var closeRun = 1;
            while (text.charAt(pos + closeRun) === ch)
                closeRun++;
            var closeAfter = text.charAt(pos + closeRun);
            if (closeRun === run && ticks % 2 === 0 && pos > start + run && !/\s/.test(text.charAt(pos - 1)) && !(ch === "_" && closeAfter && isWordChar(closeAfter))) {
                var inner = parseInline(text.slice(start + run, pos), false);
                var end = pos + run;
                if (ch === "~")
                    return { node: { type: "del", children: inner }, end: end };
                if (run === 3)
                    return { node: { type: "strong", children: [{ type: "em", children: inner }] }, end: end };
                return { node: { type: run === 2 ? "strong" : "em", children: inner }, end: end };
            }
            pos += closeRun - 1;
        }
        return null;
    }
    function inlineText(nodes) {
        var text = "";
        for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            if (node.type === "text" || node.type === "code")
                text += node.text;
            else if (node.type === "br")
                text += "\n";
            else
                text += inlineText(node.children);
        }
        return text;
    }
    return { parseMarkdown: parseMarkdown, inlineText: inlineText };
  })();
  // END GENERATED MARKDOWN PARSER

  // Turns an answer's Markdown into DOM nodes. Text goes in through textContent only, never innerHTML,
  // and links come out of the parser already limited to http, https and mailto.
  function renderMarkdown(text) {
    var root = el("div", { class: "md" });
    appendBlocks(root, markdown.parseMarkdown(text));
    return root;
  }
  function appendBlocks(parent, blocks) {
    blocks.forEach(function (block) { parent.appendChild(blockNode(block)); });
  }
  function blockNode(block) {
    var node;
    if (block.type === "paragraph") { node = el("p"); appendInlines(node, block.children); return node; }
    if (block.type === "heading") { node = el("p", { class: "md-h md-h" + block.level, role: "heading", "aria-level": String(Math.min(block.level + 2, 6)) }); appendInlines(node, block.children); return node; }
    if (block.type === "hr") return el("hr");
    if (block.type === "blockquote") { node = el("blockquote"); appendBlocks(node, block.children); return node; }
    if (block.type === "code") return codeNode(block);
    if (block.type === "list") {
      node = el(block.ordered ? "ol" : "ul", block.ordered && block.start !== 1 ? { start: String(block.start) } : null);
      block.items.forEach(function (item) {
        var li = el("li");
        if (item.length === 1 && item[0].type === "paragraph") appendInlines(li, item[0].children);
        else appendBlocks(li, item);
        node.appendChild(li);
      });
      return node;
    }
    if (block.type === "table") {
      var table = el("table");
      var head = el("tr");
      block.header.forEach(function (cell, index) { var th = el("th", { scope: "col" }); if (block.align[index]) th.style.textAlign = block.align[index]; appendInlines(th, cell); head.appendChild(th); });
      table.appendChild(el("thead", null, [head]));
      var body = el("tbody");
      block.rows.forEach(function (row) {
        var tr = el("tr");
        row.forEach(function (cell, index) { var td = el("td"); if (block.align[index]) td.style.textAlign = block.align[index]; appendInlines(td, cell); tr.appendChild(td); });
        body.appendChild(tr);
      });
      table.appendChild(body);
      return el("div", { class: "md-table" }, [table]);
    }
    return el("p", { text: "" });
  }
  function appendInlines(parent, nodes) {
    nodes.forEach(function (node) {
      if (node.type === "text") parent.appendChild(document.createTextNode(node.text));
      else if (node.type === "br") parent.appendChild(el("br"));
      else if (node.type === "code") parent.appendChild(el("code", { text: node.text }));
      else if (node.type === "link") { var a = el("a", { href: node.href, target: "_blank", rel: "noopener noreferrer nofollow" }); appendInlines(a, node.children); parent.appendChild(a); }
      else { var wrap = el(node.type === "strong" ? "strong" : node.type === "em" ? "em" : "del"); appendInlines(wrap, node.children); parent.appendChild(wrap); }
    });
  }
  function codeNode(block) {
    var copy = el("button", { type: "button", class: "md-copy", "aria-label": "Copy code", text: "Copy" });
    copy.addEventListener("click", function () {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(block.text).then(function () {
        copy.textContent = "Copied";
        copy.setAttribute("aria-label", "Copied");
        setTimeout(function () { copy.textContent = "Copy"; copy.setAttribute("aria-label", "Copy code"); }, 1500);
      }, function () { /* clipboard blocked: the code can still be selected */ });
    });
    var bar = el("div", { class: "md-code-bar" }, [el("span", { text: block.lang || "code" }), copy]);
    return el("div", { class: "md-code" }, [bar, el("pre", null, [el("code", { text: block.text })])]);
  }

  var ICONS = {
    chat: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>',
    clip: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
    file: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.4 22H7V10l4-8a3 3 0 0 1 4 3.9Z"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-8A2 2 0 0 1 5.6 2H17v12l-4 8a3 3 0 0 1-4-3.9Z"/></svg>'
  };

  var STYLES = [
    ":host{--as-primary:#4f46e5;--as-on-primary:#fff;--as-bg:#fff;--as-surface:#f4f4f6;--as-text:#18181b;--as-muted:#6b6b76;--as-border:#e4e4e7;--as-danger:#b91c1c;--as-shadow:0 18px 50px rgba(15,15,30,.18);all:initial;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:var(--as-text);font-size:14px;line-height:1.5}",
    ":host([data-scheme=dark]){--as-bg:#18181b;--as-surface:#26262b;--as-text:#f4f4f5;--as-muted:#a1a1aa;--as-border:#3f3f46;--as-danger:#f87171;--as-shadow:0 18px 50px rgba(0,0,0,.5)}",
    "@media (prefers-color-scheme:dark){:host([data-scheme=auto]){--as-bg:#18181b;--as-surface:#26262b;--as-text:#f4f4f5;--as-muted:#a1a1aa;--as-border:#3f3f46;--as-danger:#f87171;--as-shadow:0 18px 50px rgba(0,0,0,.5)}}",
    ":host([mode=full]){display:block;height:100%;min-height:320px}",
    "*{box-sizing:border-box}",
    "button{font:inherit;cursor:pointer}button:disabled{cursor:not-allowed;opacity:.55}",
    "button:focus-visible,textarea:focus-visible{outline:2px solid var(--as-primary);outline-offset:2px}",
    ".launcher{position:fixed;bottom:20px;right:20px;z-index:2147483000;width:56px;height:56px;border-radius:50%;border:0;background:var(--as-primary);color:var(--as-on-primary);display:grid;place-items:center;box-shadow:var(--as-shadow);transition:transform .15s}",
    ".launcher:hover{transform:scale(1.05)}",
    ".launcher img{width:34px;height:34px;border-radius:50%;object-fit:cover}",
    ".footer{padding:0 12px 8px;text-align:center;font-size:11px;color:var(--as-muted);overflow-wrap:anywhere}",
    ".footer a{color:inherit;text-decoration:underline}",
    ":host([data-position=left]) .launcher{right:auto;left:20px}",
    ".panel{display:flex;flex-direction:column;background:var(--as-bg);color:var(--as-text);overflow:hidden}",
    ".panel.popup{position:fixed;z-index:2147483001;bottom:88px;right:20px;width:min(390px,calc(100vw - 32px));height:min(620px,calc(100vh - 120px));border:1px solid var(--as-border);border-radius:16px;box-shadow:var(--as-shadow)}",
    ":host([data-position=left]) .panel.popup{right:auto;left:20px}",
    ".panel.full{height:100%;border:1px solid var(--as-border);border-radius:12px}",
    ".panel[hidden]{display:none}",
    "@media (max-width:480px){.panel.popup{inset:0;width:100%;height:100%;border-radius:0;border:0}}",
    ".header{display:flex;align-items:center;gap:8px;padding:12px 14px;background:var(--as-primary);color:var(--as-on-primary)}",
    ".title{flex:1;min-width:0;font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".icon-btn{display:grid;place-items:center;width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:inherit}",
    ".icon-btn:hover{background:rgba(255,255,255,.18)}",
    ".log{flex:1;overflow-y:auto;padding:16px 14px;display:flex;flex-direction:column;gap:12px}",
    ".welcome{color:var(--as-muted);font-size:13px;white-space:pre-wrap}",
    ".starters{display:grid;gap:8px}",
    ".starter{text-align:left;padding:9px 12px;border-radius:10px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font-size:13px}",
    ".starter:hover{border-color:var(--as-primary)}",
    ".row{display:flex}.row.user{justify-content:flex-end}",
    ".bubble{max-width:85%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}",
    ".user .bubble{background:var(--as-primary);color:var(--as-on-primary);border-bottom-right-radius:4px}",
    ".bot .bubble{background:var(--as-surface);border-bottom-left-radius:4px}",
    ".bot .bubble.error{color:var(--as-danger)}",
    ".bot .bubble.stopped{color:var(--as-muted);font-style:italic}",
    ".bubble.has-md{white-space:normal}",
    ".md{display:grid;gap:8px;min-width:0}.md p{margin:0}.md ul,.md ol{margin:0;padding-left:20px;display:grid;gap:4px}",
    ".md-h{font-weight:600}.md-h1{font-size:16px}.md a{color:inherit;text-decoration:underline;text-underline-offset:2px}",
    ".md code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;background:rgba(127,127,127,.16);padding:1px 4px;border-radius:4px}",
    ".md blockquote{margin:0;padding-left:10px;border-left:2px solid var(--as-border);color:var(--as-muted);display:grid;gap:8px}",
    ".md hr{border:0;border-top:1px solid var(--as-border);margin:2px 0;width:100%}",
    ".md-code{border:1px solid var(--as-border);border-radius:8px;overflow:hidden;min-width:0}",
    ".md-code-bar{display:flex;justify-content:space-between;align-items:center;padding:2px 8px;font-size:11px;color:var(--as-muted);border-bottom:1px solid var(--as-border)}",
    ".md-copy{border:0;background:transparent;color:inherit;font-size:11px;padding:2px 4px;border-radius:4px;cursor:pointer}.md-copy:hover{background:rgba(127,127,127,.16)}",
    ".md-code pre{margin:0;padding:8px;overflow-x:auto;font-size:12px;line-height:1.5}.md-code pre code{background:none;padding:0}",
    ".md-table{position:relative;max-width:100%;overflow-x:auto;border:1px solid var(--as-border);border-radius:8px}",
    ".md table{border-collapse:collapse;width:100%;font-size:13px}.md th,.md td{padding:4px 8px;text-align:left;vertical-align:top}",
    ".md thead{background:rgba(127,127,127,.1)}.md tbody tr{border-top:1px solid var(--as-border)}",
    ".start-form{display:grid;gap:10px;padding:12px;border-top:1px solid var(--as-border);max-height:60%;overflow-y:auto}.start-form[hidden],.composer[hidden]{display:none}",
    ".form-title{font-weight:600;font-size:15px}.form-field{display:grid;gap:4px;font-size:13px}.form-check{display:flex;gap:8px;align-items:center;font-size:13px}",
    ".form-field input,.form-field select{padding:8px 10px;border-radius:8px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font:inherit;font-size:14px}",
    ".start-form .btn{justify-self:end}",
    ".follow-ups{display:flex;flex-wrap:wrap;gap:6px}.follow-ups .starter{padding:6px 10px;font-size:12px}",
    ".meta{display:grid;gap:6px;max-width:85%;margin-top:6px}",
    ".sources{font-size:12px;color:var(--as-muted)}",
    ".feedback{display:flex;gap:4px}",
    ".fb{display:grid;place-items:center;width:26px;height:26px;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--as-muted)}",
    ".fb:hover,.fb[aria-pressed=true]{border-color:var(--as-border);color:var(--as-text)}",
    ".action{display:grid;gap:8px;padding:10px;border:1px solid var(--as-border);border-radius:10px;background:var(--as-bg)}",
    ".action code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--as-muted);overflow-wrap:anywhere}",
    ".action textarea{width:100%;min-height:52px;resize:vertical;padding:8px;border-radius:8px;border:1px solid var(--as-border);background:var(--as-surface);color:var(--as-text);font:inherit;font-size:13px}",
    ".action .buttons{display:flex;gap:8px;flex-wrap:wrap}",
    ".btn{padding:7px 14px;border-radius:8px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font-size:13px;font-weight:500}",
    ".btn.primary{background:var(--as-primary);border-color:var(--as-primary);color:var(--as-on-primary)}",
    ".answered{font-size:12px;color:var(--as-muted)}",
    ".typing{display:inline-flex;gap:4px}.typing i{width:6px;height:6px;border-radius:50%;background:var(--as-muted);animation:as-b 1s infinite ease-in-out}.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}",
    "@keyframes as-b{0%,80%,100%{opacity:.3;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}",
    "@media (prefers-reduced-motion:reduce){.typing i{animation:none}.launcher{transition:none}}",
    ".composer{display:flex;gap:8px;align-items:flex-end;padding:10px 12px;border-top:1px solid var(--as-border)}",
    ".composer textarea{flex:1;min-height:40px;max-height:140px;resize:none;padding:9px 11px;border-radius:10px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font:inherit;font-size:14px}",
    ".send{display:grid;place-items:center;width:40px;height:40px;border-radius:10px;border:0;background:var(--as-primary);color:var(--as-on-primary)}",
    ".attach{display:grid;place-items:center;width:40px;height:40px;border-radius:10px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-muted)}",
    ".attach:hover{color:var(--as-text);border-color:var(--as-primary)}.attach[hidden],.chips[hidden],.upload-error[hidden]{display:none}",
    ".chips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px 0;list-style:none;margin:0}",
    ".chip{display:flex;align-items:center;gap:6px;max-width:100%;padding:3px 4px 3px 6px;border:1px solid var(--as-border);border-radius:8px;background:var(--as-surface);font-size:12px}",
    ".chip img{width:24px;height:24px;border-radius:4px;object-fit:cover}.chip span{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".chip button{display:grid;place-items:center;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:var(--as-muted)}.chip button:hover{color:var(--as-text)}",
    ".upload-error{margin:6px 12px 0;font-size:12px;color:var(--as-danger)}",
    ".sent-files{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;margin-bottom:4px;max-width:85%}",
    ".sent-files img{max-width:140px;max-height:110px;border-radius:10px;border:1px solid var(--as-border);object-fit:cover}",
    ".notice{margin:auto;max-width:280px;text-align:center;color:var(--as-muted);font-size:13px}",
    ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}"
  ].join("\n");

  function readEvents(response, onEvent) {
    var reader = response.body.getReader();
    var decoder = new TextDecoder();
    var buffer = "";
    function consume(frame) {
      var event = "message";
      var data = [];
      frame.split("\n").forEach(function (line) {
        if (line.indexOf("event:") === 0) event = line.slice(6).trim();
        if (line.indexOf("data:") === 0) data.push(line.slice(5).trim());
      });
      if (!data.length) return;
      try { onEvent(event, JSON.parse(data.join("\n"))); } catch (error) { /* ignore a malformed frame */ }
    }
    function pump() {
      return reader.read().then(function (result) {
        buffer = (buffer + decoder.decode(result.value || new Uint8Array(), { stream: !result.done })).replace(/\r\n/g, "\n");
        var frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        frames.forEach(consume);
        if (result.done) { if (buffer.trim()) consume(buffer); return; }
        return pump();
      });
    }
    return pump();
  }

  class AgentStudioChatbot extends HTMLElement {}

  AgentStudioChatbot.prototype.connectedCallback = function () {
    if (this._ready) return;
    this._ready = true;
    var self = this;
    var options = this.config || {};
    var attr = function (name) { return self.getAttribute(name) || undefined; };
    var theme = options.theme || {};
    this.opts = {
      flowId: options.flowId || attr("flow-id"),
      apiHost: String(options.apiHost || attr("api-host") || scriptHost).replace(/\/+$/, ""),
      apiKey: options.apiKey || attr("api-key"),
      mode: (options.mode || attr("mode")) === "full" ? "full" : "popup",
      theme: {
        primaryColor: validColor(theme.primaryColor || attr("primary-color")),
        title: theme.title || attr("title"),
        welcomeMessage: theme.welcomeMessage || attr("welcome-message"),
        placeholder: theme.placeholder || attr("placeholder"),
        colorScheme: theme.colorScheme || attr("color-scheme") || "auto",
        position: theme.position || attr("position") || "right"
      },
      starterPrompts: Array.isArray(options.starterPrompts) ? options.starterPrompts : undefined,
      overrideConfig: options.overrideConfig,
      open: options.open === true || this.hasAttribute("open")
    };
    this.setAttribute("mode", this.opts.mode);
    this.setAttribute("data-scheme", ["light", "dark"].indexOf(this.opts.theme.colorScheme) >= 0 ? this.opts.theme.colorScheme : "auto");
    this.setAttribute("data-position", this.opts.theme.position === "left" ? "left" : "right");
    this.root = this.attachShadow({ mode: "open" });
    this.root.appendChild(el("style", { text: STYLES }));
    if (!this.opts.flowId) {
      this.root.appendChild(el("p", { class: "notice", text: "agentstudio: set flow-id to the ID of your flow." }));
      return;
    }
    this.storageKey = "agentstudio:" + this.opts.flowId;
    this.chatId = storageGet(this.storageKey + ":chatId") || uuid();
    storageSet(this.storageKey + ":chatId", this.chatId);
    this.messages = [];
    try { this.messages = JSON.parse(storageGet(this.storageKey + ":messages") || "[]").slice(-MAX_STORED_MESSAGES); } catch (error) { this.messages = []; }
    this.busy = false;
    this.settings = { title: "Chat", welcomeMessage: "", placeholder: "Type a message", starterPrompts: [], chatFeedback: false, uploads: null };
    this.pendingUploads = [];
    this.build();
    this.loadSettings();
  };

  AgentStudioChatbot.prototype.disconnectedCallback = function () {
    if (this.controller) this.controller.abort();
  };

  AgentStudioChatbot.prototype.headers = function (json) {
    var headers = {};
    if (json) headers["Content-Type"] = "application/json";
    if (this.opts.apiKey) headers.Authorization = "Bearer " + this.opts.apiKey;
    return headers;
  };

  AgentStudioChatbot.prototype.url = function (path) {
    return this.opts.apiHost + path;
  };

  AgentStudioChatbot.prototype.loadSettings = function () {
    var self = this;
    fetch(this.url("/api/v1/public-chatbotConfig/" + encodeURIComponent(this.opts.flowId)), { headers: this.headers(false) })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          if (!response.ok) throw new Error(body.message || "This chat is not available.");
          return body;
        });
      })
      .then(function (body) {
        self.settings = {
          title: body.title || "Chat",
          welcomeMessage: body.welcomeMessage || "",
          placeholder: body.placeholder || "Type a message",
          starterPrompts: Array.isArray(body.starterPrompts) ? body.starterPrompts : [],
          chatFeedback: body.chatFeedback === true,
          primaryColor: validColor(body.primaryColor),
          footerText: typeof body.footerText === "string" ? body.footerText : "",
          footerLink: httpsUrl(body.footerLink),
          showPoweredBy: body.showPoweredBy !== false,
          launcherIconUrl: httpsUrl(body.launcherIconUrl),
          uploads: readUploads(body.uploads),
          startForm: readStartForm(body.startForm)
        };
        self.settingsLoaded = true;
        self.applyTheme();
        self.render();
      })
      .catch(function (error) {
        self.unavailable = error.message || "This chat is not available.";
        self.render();
      });
  };

  var IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

  /** What the flow accepts in chat, from the config endpoint. Anything odd turns uploads off. */
  function readUploads(value) {
    if (!value || typeof value !== "object") return null;
    var images = value.images || {};
    var files = value.files || {};
    var number = function (item, fallback) { return typeof item === "number" && item > 0 ? item : fallback; };
    var result = {
      images: { enabled: images.enabled === true, maxFiles: number(images.maxFiles, 4), maxBytes: number(images.maxBytes, 4194304) },
      files: { enabled: files.enabled === true && Array.isArray(files.extensions), maxFiles: number(files.maxFiles, 5), maxBytes: number(files.maxBytes, 4194304), extensions: Array.isArray(files.extensions) ? files.extensions.filter(function (item) { return typeof item === "string"; }) : [] }
    };
    return result.images.enabled || result.files.enabled ? result : null;
  }

  /** The Start node's form, from the config endpoint, or null for a chat flow. */
  function readStartForm(value) {
    if (!value || typeof value !== "object" || !Array.isArray(value.fields) || !value.fields.length) return null;
    return {
      title: typeof value.title === "string" ? value.title : "",
      description: typeof value.description === "string" ? value.description : "",
      fields: value.fields.filter(function (field) { return field && typeof field.name === "string"; }).map(function (field) {
        return {
          name: field.name,
          label: typeof field.label === "string" && field.label ? field.label : field.name,
          type: ["string", "number", "boolean", "options"].indexOf(field.type) >= 0 ? field.type : "string",
          required: field.required === true,
          options: Array.isArray(field.options) ? field.options.filter(function (option) { return typeof option === "string"; }) : []
        };
      })
    };
  }

  /** Shows the form instead of the message box when the flow starts with a form. */
  AgentStudioChatbot.prototype.renderStartForm = function () {
    var self = this;
    var form = this.settings.startForm;
    var box = this.formBox;
    while (box.firstChild) box.removeChild(box.firstChild);
    box.hidden = !form;
    this.composer.hidden = !!form;
    if (!form) return;
    var inputs = {};
    if (form.title) box.appendChild(el("div", { class: "form-title", text: form.title }));
    if (form.description) box.appendChild(el("p", { class: "welcome", text: form.description }));
    form.fields.forEach(function (field) {
      var id = "as-form-" + field.name;
      var label = field.label + (field.required && field.type !== "boolean" ? " *" : "");
      var input;
      if (field.type === "boolean") {
        input = el("input", { type: "checkbox", id: id });
        box.appendChild(el("label", { class: "form-check", for: id }, [input, el("span", { text: field.label })]));
      } else {
        if (field.type === "options") {
          input = el("select", { id: id }, [el("option", { value: "", text: "Choose…" })].concat(field.options.map(function (option) { return el("option", { value: option, text: option }); })));
        } else {
          input = el("input", { id: id, type: field.type === "number" ? "number" : "text", maxlength: "10000" });
        }
        box.appendChild(el("label", { class: "form-field", for: id }, [el("span", { text: label }), input]));
      }
      inputs[field.name] = input;
    });
    var error = el("p", { class: "upload-error", role: "alert", hidden: "" });
    box.appendChild(error);
    box.appendChild(el("button", { class: "btn primary", type: "submit", text: "Submit" }));
    box.onsubmit = function (event) {
      event.preventDefault();
      if (self.busy || self.waitingAction()) return;
      var values = {};
      var lines = [];
      for (var i = 0; i < form.fields.length; i += 1) {
        var field = form.fields[i];
        var input = inputs[field.name];
        var value;
        if (field.type === "boolean") value = input.checked;
        else {
          var text = String(input.value || "").trim();
          if (!text) {
            if (field.required) { error.textContent = "Fill in " + field.label; error.hidden = false; input.focus(); return; }
            continue;
          }
          value = field.type === "number" ? Number(text) : text;
          if (field.type === "number" && !isFinite(value)) { error.textContent = field.label + " must be a number"; error.hidden = false; input.focus(); return; }
        }
        values[field.name] = value;
        lines.push(field.label + ": " + (value === true ? "Yes" : value === false ? "No" : value));
      }
      error.hidden = true;
      var body = { form: values, streaming: true, chatId: self.chatId };
      if (self.opts.overrideConfig) body.overrideConfig = self.opts.overrideConfig;
      self.stream(body, lines.join("\n") || "Form submitted");
      self.renderStartForm();
    };
  };

  function extensionOf(name) {
    var match = /\.([a-z0-9]+)$/i.exec(name || "");
    return match ? match[1].toLowerCase() : "";
  }

  /** Shows the attach button when the flow accepts uploads, with a matching file picker. */
  AgentStudioChatbot.prototype.applyUploads = function () {
    var uploads = this.settings.uploads;
    this.attachButton.hidden = !uploads;
    if (!uploads) return;
    var accept = [];
    if (uploads.images.enabled) accept = accept.concat(IMAGE_TYPES);
    if (uploads.files.enabled) accept = accept.concat(uploads.files.extensions.map(function (item) { return "." + item; }));
    this.fileInput.setAttribute("accept", accept.join(","));
    var label = uploads.images.enabled && uploads.files.enabled ? "Attach images or files" : uploads.images.enabled ? "Attach images" : "Attach files";
    this.attachButton.setAttribute("aria-label", label);
    this.attachButton.setAttribute("title", label);
  };

  /** Reads picked or dropped files into uploads, refusing types and sizes the flow does not accept. */
  AgentStudioChatbot.prototype.addFiles = function (files) {
    var self = this;
    var uploads = this.settings.uploads;
    if (!uploads) return;
    var problems = [];
    var reads = Array.prototype.slice.call(files).map(function (file) {
      var asImage = IMAGE_TYPES.indexOf(file.type) >= 0 && uploads.images.enabled;
      var asFile = !asImage && uploads.files.enabled && uploads.files.extensions.indexOf(extensionOf(file.name)) >= 0;
      if (!asImage && !asFile) { problems.push(file.name + ": this type of file can't be attached here"); return null; }
      var limits = asImage ? uploads.images : uploads.files;
      if (file.size > limits.maxBytes) { problems.push(file.name + " is larger than " + Math.round(limits.maxBytes / 1048576) + " MB"); return null; }
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onload = function () { resolve({ file: file, image: asImage, data: String(reader.result) }); };
        reader.onerror = function () { problems.push(file.name + " could not be read"); resolve(null); };
        reader.readAsDataURL(file);
      });
    });
    Promise.all(reads).then(function (results) {
      results.forEach(function (result) {
        if (!result) return;
        var limits = result.image ? uploads.images : uploads.files;
        var sameKind = self.pendingUploads.filter(function (item) { return (item.upload.type === "file") === result.image; }).length;
        if (sameKind >= limits.maxFiles) { problems.push("Attach at most " + limits.maxFiles + (result.image ? " images" : " files") + " to one message"); return; }
        self.pendingUploads.push({
          id: uuid(),
          upload: { type: result.image ? "file" : "file:full", name: result.file.name, mime: result.file.type, data: result.data },
          preview: result.image ? result.data : ""
        });
      });
      self.uploadError.textContent = problems.join(". ");
      self.uploadError.hidden = !problems.length;
      self.renderChips();
    });
  };

  AgentStudioChatbot.prototype.renderChips = function () {
    var self = this;
    var chips = this.chips;
    while (chips.firstChild) chips.removeChild(chips.firstChild);
    this.pendingUploads.forEach(function (item) {
      var chip = el("li", { class: "chip" });
      if (item.preview) chip.appendChild(el("img", { src: item.preview, alt: "" }));
      else { var icon = el("i"); icon.innerHTML = ICONS.file; chip.appendChild(icon); }
      chip.appendChild(el("span", { text: item.upload.name, title: item.upload.name }));
      var remove = el("button", { type: "button", "aria-label": "Remove " + item.upload.name, onclick: function () {
        self.pendingUploads = self.pendingUploads.filter(function (other) { return other.id !== item.id; });
        self.renderChips();
        self.input.focus();
      } });
      remove.innerHTML = ICONS.close;
      chip.appendChild(remove);
      chips.appendChild(chip);
    });
    chips.hidden = !this.pendingUploads.length;
  };

  AgentStudioChatbot.prototype.applyTheme = function () {
    var color = this.opts.theme.primaryColor || this.settings.primaryColor;
    if (color) this.style.setProperty("--as-primary", color);
    this.titleNode.textContent = this.opts.theme.title || this.settings.title;
    this.input.placeholder = this.opts.theme.placeholder || this.settings.placeholder;
    this.applyUploads();
    this.renderStartForm();
    this.renderFooter();
    if (this.launcher && this.panel.hidden) this.setLauncherIcon(false);
  };

  /** Your footer line (linked when a link is set) and, unless turned off, "Powered by Agent Creator". */
  AgentStudioChatbot.prototype.renderFooter = function () {
    var footer = this.footer;
    var settings = this.settings;
    while (footer.firstChild) footer.removeChild(footer.firstChild);
    if (settings.footerText) {
      footer.appendChild(settings.footerLink
        ? el("a", { href: settings.footerLink, target: "_blank", rel: "noopener noreferrer", text: settings.footerText })
        : el("span", { text: settings.footerText }));
    }
    if (settings.showPoweredBy !== false && this.settingsLoaded) {
      if (settings.footerText) footer.appendChild(document.createTextNode(" · "));
      footer.appendChild(el("span", { text: "Powered by Agent Creator" }));
    }
    footer.hidden = !footer.firstChild;
  };

  /** The launcher shows your icon (or the chat icon) while closed, and a close icon while open. */
  AgentStudioChatbot.prototype.setLauncherIcon = function (open) {
    var launcher = this.launcher;
    while (launcher.firstChild) launcher.removeChild(launcher.firstChild);
    if (open) launcher.innerHTML = ICONS.close;
    else if (this.settings.launcherIconUrl) launcher.appendChild(el("img", { src: this.settings.launcherIconUrl, alt: "" }));
    else launcher.innerHTML = ICONS.chat;
  };

  AgentStudioChatbot.prototype.build = function () {
    var self = this;
    var popup = this.opts.mode === "popup";
    this.titleNode = el("div", { class: "title", text: this.opts.theme.title || "Chat" });
    this.log = el("div", { class: "log", role: "log", "aria-live": "polite", "aria-label": "Conversation" });
    this.input = el("textarea", { rows: "1", "aria-label": "Message", maxlength: "20000", placeholder: "Type a message" });
    this.input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); self.submit(); }
    });
    this.input.addEventListener("input", function () {
      self.input.style.height = "auto";
      self.input.style.height = Math.min(140, self.input.scrollHeight) + "px";
    });
    this.sendButton = el("button", { class: "send", type: "button", "aria-label": "Send message", onclick: function () { if (self.busy) self.stop(); else self.submit(); } });
    this.sendButton.innerHTML = ICONS.send;
    this.fileInput = el("input", { type: "file", multiple: "", hidden: "", tabindex: "-1", "aria-hidden": "true" });
    this.fileInput.addEventListener("change", function () {
      var files = self.fileInput.files;
      if (files && files.length) self.addFiles(files);
      self.fileInput.value = "";
    });
    this.attachButton = el("button", { class: "attach", type: "button", hidden: "", "aria-label": "Attach files", onclick: function () { self.fileInput.click(); } });
    this.attachButton.innerHTML = ICONS.clip;
    this.chips = el("ul", { class: "chips", hidden: "", "aria-label": "Attachments" });
    this.uploadError = el("p", { class: "upload-error", role: "alert", hidden: "" });
    var reset = el("button", { class: "icon-btn", type: "button", title: "Start a new conversation", "aria-label": "Start a new conversation", onclick: function () { self.reset(); } });
    reset.innerHTML = ICONS.refresh;
    var header = el("div", { class: "header" }, [this.titleNode, reset]);
    if (popup) {
      var close = el("button", { class: "icon-btn", type: "button", "aria-label": "Close chat", onclick: function () { self.toggle(false); } });
      close.innerHTML = ICONS.close;
      header.appendChild(close);
    }
    this.panel = el("div", { class: "panel " + this.opts.mode, role: popup ? "dialog" : "region", "aria-label": "Chat" }, [
      header,
      this.log,
      this.chips,
      this.uploadError,
      this.formBox = el("form", { class: "start-form", hidden: "", "aria-label": "Form" }),
      this.composer = el("div", { class: "composer" }, [this.attachButton, this.fileInput, this.input, this.sendButton]),
      this.footer = el("div", { class: "footer" })
    ]);
    this.footer.hidden = true;
    if (popup) {
      this.launcher = el("button", { class: "launcher", type: "button", "aria-label": "Open chat", "aria-expanded": "false", onclick: function () { self.toggle(); } });
      this.launcher.innerHTML = ICONS.chat;
      this.root.appendChild(this.launcher);
      this.panel.hidden = !this.opts.open;
      if (this.opts.open) this.launcher.setAttribute("aria-expanded", "true");
      this.panel.addEventListener("keydown", function (event) { if (event.key === "Escape") self.toggle(false); });
    }
    this.panel.addEventListener("dragover", function (event) {
      if (self.settings.uploads && event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types, "Files") >= 0) event.preventDefault();
    });
    this.panel.addEventListener("drop", function (event) {
      if (!self.settings.uploads || !event.dataTransfer || !event.dataTransfer.files.length) return;
      event.preventDefault();
      self.addFiles(event.dataTransfer.files);
    });
    this.root.appendChild(this.panel);
    this.render();
  };

  AgentStudioChatbot.prototype.toggle = function (open) {
    if (!this.launcher) return;
    var next = typeof open === "boolean" ? open : this.panel.hidden;
    this.panel.hidden = !next;
    this.launcher.setAttribute("aria-expanded", String(next));
    this.setLauncherIcon(next);
    this.launcher.setAttribute("aria-label", next ? "Close chat" : "Open chat");
    if (next) { this.input.focus(); this.scrollDown(); } else this.launcher.focus();
  };

  AgentStudioChatbot.prototype.persist = function () {
    var saved = this.messages.slice(-MAX_STORED_MESSAGES).map(function (message) {
      var copy = Object.assign({}, message);
      delete copy.pending;
      // Image previews are too large for localStorage; keep the names.
      if (copy.attachments) copy.attachments = copy.attachments.map(function (item) { return { name: item.name }; });
      return copy;
    });
    storageSet(this.storageKey + ":messages", JSON.stringify(saved));
  };

  AgentStudioChatbot.prototype.reset = function () {
    if (this.busy) this.stop();
    this.chatId = uuid();
    storageSet(this.storageKey + ":chatId", this.chatId);
    this.messages = [];
    this.pendingUploads = [];
    this.renderChips();
    this.uploadError.hidden = true;
    this.persist();
    this.render();
    this.input.focus();
  };

  AgentStudioChatbot.prototype.scrollDown = function () {
    var log = this.log;
    window.requestAnimationFrame(function () { log.scrollTop = log.scrollHeight; });
  };

  AgentStudioChatbot.prototype.setBusy = function (busy) {
    this.busy = busy;
    this.sendButton.innerHTML = busy ? ICONS.stop : ICONS.send;
    this.sendButton.setAttribute("aria-label", busy ? "Stop" : "Send message");
  };

  AgentStudioChatbot.prototype.waitingAction = function () {
    var last = this.messages[this.messages.length - 1];
    return last && last.role === "bot" && last.action && !last.answered ? last : null;
  };

  AgentStudioChatbot.prototype.render = function () {
    var self = this;
    var log = this.log;
    log.textContent = "";
    if (this.unavailable) {
      log.appendChild(el("p", { class: "notice", role: "alert", text: this.unavailable }));
      this.input.disabled = true;
      this.sendButton.disabled = true;
      this.attachButton.disabled = true;
      return;
    }
    this.input.disabled = false;
    this.sendButton.disabled = false;
    this.attachButton.disabled = false;
    if (!this.messages.length) {
      var welcome = this.opts.theme.welcomeMessage || this.settings.welcomeMessage;
      if (welcome) log.appendChild(el("p", { class: "welcome", text: welcome }));
      var prompts = this.opts.starterPrompts || this.settings.starterPrompts;
      if (prompts.length && !this.settings.startForm) {
        log.appendChild(el("div", { class: "starters" }, prompts.slice(0, 10).map(function (prompt) {
          return el("button", { class: "starter", type: "button", text: prompt, onclick: function () { self.send(prompt); } });
        })));
      }
    }
    this.messages.forEach(function (message) { log.appendChild(self.renderMessage(message)); });
    this.scrollDown();
  };

  AgentStudioChatbot.prototype.renderMessage = function (message) {
    var self = this;
    var row = el("div", { class: "row " + (message.role === "user" ? "user" : "bot") });
    var column = el("div", { style: "display:grid;justify-items:" + (message.role === "user" ? "end" : "start") + ";min-width:0;width:100%" });
    if (message.attachments && message.attachments.length) {
      column.appendChild(el("div", { class: "sent-files", "aria-label": "Attached" }, message.attachments.map(function (item) {
        if (item.preview) return el("img", { src: item.preview, alt: item.name });
        var chip = el("span", { class: "chip" });
        var icon = el("i");
        icon.innerHTML = ICONS.file;
        chip.appendChild(icon);
        chip.appendChild(el("span", { text: item.name }));
        return chip;
      })));
    }
    var bubble = el("div", { class: "bubble" + (message.outcome ? " " + message.outcome : "") });
    if (message.pending && !message.text) {
      bubble.appendChild(el("span", { class: "typing", "aria-label": "Assistant is typing" }, [el("i"), el("i"), el("i")]));
    } else if (message.role === "bot" && !message.outcome && message.text) {
      bubble.className += " has-md";
      bubble.appendChild(renderMarkdown(message.text));
    } else {
      bubble.textContent = message.text;
    }
    column.appendChild(bubble);
    if (message.role === "bot" && !message.pending) {
      var meta = el("div", { class: "meta" });
      if (message.sources && message.sources.length) {
        var names = [];
        message.sources.forEach(function (source) { if (names.indexOf(source.name) < 0) names.push(source.name); });
        meta.appendChild(el("div", { class: "sources", text: "Sources: " + names.join(", ") }));
      }
      if (message.action) meta.appendChild(this.renderAction(message));
      var isLast = this.messages[this.messages.length - 1] === message;
      if (message.followUps && message.followUps.length && isLast && !this.busy) {
        meta.appendChild(el("div", { class: "follow-ups", role: "group", "aria-label": "Suggested follow-up questions" }, message.followUps.map(function (prompt) {
          return el("button", { class: "starter", type: "button", text: prompt, onclick: function () { self.send(prompt); } });
        })));
      }
      if (this.settings.chatFeedback && message.messageId && !message.outcome && !message.action) {
        var up = el("button", { class: "fb", type: "button", "aria-label": "Helpful", "aria-pressed": String(message.rating === "THUMBS_UP"), onclick: function () { self.rate(message, "THUMBS_UP"); } });
        up.innerHTML = ICONS.up;
        var down = el("button", { class: "fb", type: "button", "aria-label": "Not helpful", "aria-pressed": String(message.rating === "THUMBS_DOWN"), onclick: function () { self.rate(message, "THUMBS_DOWN"); } });
        down.innerHTML = ICONS.down;
        meta.appendChild(el("div", { class: "feedback" }, [up, down]));
      }
      if (meta.childNodes.length) column.appendChild(meta);
    }
    row.appendChild(column);
    return row;
  };

  AgentStudioChatbot.prototype.renderAction = function (message) {
    var self = this;
    var action = message.action;
    if (message.answered) return el("div", { class: "answered", text: "You chose " + message.answered + "." });
    var box = el("div", { class: "action", role: "group", "aria-label": "Your decision" });
    (action.toolCalls || []).forEach(function (call) {
      box.appendChild(el("code", { text: call.name + " " + JSON.stringify(call.args || {}) }));
    });
    var note = null;
    if (action.feedback) {
      note = el("textarea", { "aria-label": "Optional feedback", placeholder: "Optional feedback", maxlength: "4000" });
      box.appendChild(note);
    }
    box.appendChild(el("div", { class: "buttons" }, (action.buttons || []).map(function (button) {
      return el("button", {
        class: "btn" + (button.type === "proceed" ? " primary" : ""),
        type: "button",
        text: button.label,
        disabled: self.busy,
        onclick: function () { self.answer(message, button, note ? note.value : ""); }
      });
    })));
    return box;
  };

  AgentStudioChatbot.prototype.rate = function (message, rating) {
    var previous = message.rating;
    message.rating = rating;
    this.persist();
    this.render();
    var self = this;
    fetch(this.url("/api/v1/feedback?flowId=" + encodeURIComponent(this.opts.flowId)), {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify({ chatflowid: this.opts.flowId, chatId: this.chatId, messageId: message.messageId, rating: rating })
    }).then(function (response) { if (!response.ok) throw new Error(); }).catch(function () {
      message.rating = previous;
      self.persist();
      self.render();
    });
  };

  AgentStudioChatbot.prototype.submit = function () {
    var text = this.input.value.trim();
    if (!text || this.busy) return;
    this.input.value = "";
    this.input.style.height = "auto";
    this.send(text);
  };

  AgentStudioChatbot.prototype.send = function (question) {
    if (this.busy) return;
    if (this.waitingAction()) {
      this.messages.push({ role: "bot", text: "Please choose one of the options above first.", outcome: "stopped", local: true });
      this.render();
      return;
    }
    var body = { question: question, streaming: true, chatId: this.chatId };
    if (this.opts.overrideConfig) body.overrideConfig = this.opts.overrideConfig;
    var attached = this.pendingUploads;
    if (attached.length) body.uploads = attached.map(function (item) { return item.upload; });
    this.pendingUploads = [];
    this.renderChips();
    this.uploadError.hidden = true;
    this.stream(body, question, attached.map(function (item) { return item.preview ? { name: item.upload.name, preview: item.preview } : { name: item.upload.name }; }));
  };

  AgentStudioChatbot.prototype.answer = function (message, button, feedback) {
    if (this.busy) return;
    var note = (feedback || "").trim();
    message.answered = button.label;
    this.stream({
      streaming: true,
      chatId: this.chatId,
      humanInput: { type: button.type, feedback: note || undefined, actionId: message.action.id }
    }, note ? button.label + ": " + note : button.label);
  };

  AgentStudioChatbot.prototype.stop = function () {
    if (this.controller) this.controller.abort();
    fetch(this.url("/api/v1/chatmessage/abort/" + encodeURIComponent(this.opts.flowId) + "/" + encodeURIComponent(this.chatId)), { method: "PUT", headers: this.headers(false) }).catch(function () {});
  };

  AgentStudioChatbot.prototype.stream = function (body, userText, attachments) {
    var self = this;
    this.messages = this.messages.filter(function (message) { return !message.local; });
    this.messages.push(attachments && attachments.length ? { role: "user", text: userText, attachments: attachments } : { role: "user", text: userText });
    var reply = { role: "bot", text: "", pending: true };
    this.messages.push(reply);
    this.setBusy(true);
    this.render();
    var controller = new AbortController();
    this.controller = controller;
    // Tokens arrive faster than frames: re-render (and re-parse the Markdown) at most once per frame.
    var scheduled = false;
    var update = function () {
      if (scheduled) return;
      scheduled = true;
      (window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); })(function () {
        scheduled = false;
        var last = self.log.lastElementChild;
        if (last) self.log.replaceChild(self.renderMessage(reply), last);
        self.scrollDown();
      });
    };

    fetch(this.url("/api/v1/prediction/" + encodeURIComponent(this.opts.flowId)), {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(body),
      signal: controller.signal
    }).then(function (response) {
      if (!response.ok || !response.body) {
        return response.json().catch(function () { return {}; }).then(function (result) {
          throw new Error(result.message || "The assistant could not answer.");
        });
      }
      return readEvents(response, function (event, data) {
        if (event === "token" && typeof data.token === "string") { reply.text += data.token; update(); }
        else if (event === "metadata" && data.chatMessageId) reply.messageId = data.chatMessageId;
        else if (event === "sourceDocuments" && Array.isArray(data)) reply.sources = data;
        else if (event === "action" && data && data.id) { reply.action = data; if (!reply.text) reply.text = data.message; }
        else if (event === "followUpPrompts" && Array.isArray(data)) reply.followUps = data.filter(function (item) { return typeof item === "string"; }).slice(0, 3);
        else if (event === "error" || event === "abort") { reply.text = reply.text || data.message || "Something went wrong."; reply.outcome = event === "abort" ? "stopped" : "error"; }
        else if (event === "end" && typeof data.text === "string" && !reply.text) reply.text = data.text;
      });
    }).catch(function (error) {
      if (controller.signal.aborted) { reply.text = reply.text || "Stopped."; reply.outcome = reply.outcome || "stopped"; }
      else { reply.text = reply.text || error.message || "The assistant could not answer."; reply.outcome = "error"; }
    }).then(function () {
      reply.pending = false;
      if (!reply.text) { reply.text = "No answer was returned."; reply.outcome = "error"; }
      self.controller = null;
      self.setBusy(false);
      self.persist();
      self.render();
    });
  };

  if (!window.customElements.get(TAG)) window.customElements.define(TAG, AgentStudioChatbot);

  var instances = [];
  window.AgentStudio = {
    version: "1.0.0",
    /** Adds a chatbot to the page and returns its element. */
    init: function (config) {
      if (!config || !config.flowId) throw new Error("AgentStudio.init needs a flowId");
      var node = document.createElement(TAG);
      node.config = config;
      var target = config.target ? (typeof config.target === "string" ? document.querySelector(config.target) : config.target) : null;
      if (config.mode === "full" && !target) throw new Error("AgentStudio.init in full mode needs a target element");
      (target || document.body).appendChild(node);
      instances.push(node);
      return node;
    },
    /** Removes every chatbot added with init. */
    destroy: function () {
      instances.splice(0).forEach(function (node) { node.remove(); });
    }
  };
})();
