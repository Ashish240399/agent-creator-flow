import test from "node:test";
import assert from "node:assert/strict";
import { MARKDOWN_MAX_LENGTH, inlineText, parseInline, parseMarkdown, safeHref } from "../src/lib/markdown.ts";

const text = (value) => ({ type: "text", text: value });
const p = (...children) => ({ type: "paragraph", children });

test("plain text is one paragraph; a single newline is a line break", () => {
  assert.deepEqual(parseMarkdown("Hello there"), [p(text("Hello there"))]);
  assert.deepEqual(parseMarkdown("one\ntwo"), [p(text("one"), { type: "br" }, text("two"))]);
  assert.deepEqual(parseMarkdown("one\n\ntwo"), [p(text("one")), p(text("two"))]);
  assert.deepEqual(parseMarkdown(""), []);
  assert.deepEqual(parseMarkdown(null), []);
});

test("bold, italic, both, strikethrough and inline code", () => {
  assert.deepEqual(parseInline("**bold** and *it* and ***both*** ~~gone~~ `x = 1`", false), [
    { type: "strong", children: [text("bold")] }, text(" and "),
    { type: "em", children: [text("it")] }, text(" and "),
    { type: "strong", children: [{ type: "em", children: [text("both")] }] }, text(" "),
    { type: "del", children: [text("gone")] }, text(" "),
    { type: "code", text: "x = 1" },
  ]);
  assert.deepEqual(parseInline("__strong__ _em_", false), [{ type: "strong", children: [text("strong")] }, text(" "), { type: "em", children: [text("em")] }]);
});

test("things that look like emphasis but are not stay literal", () => {
  assert.deepEqual(parseInline("snake_case_name and 2 * 3 * 4", false), [text("snake_case_name and 2 * 3 * 4")]);
  assert.deepEqual(parseInline("** not bold **", false), [text("** not bold **")]);
  assert.deepEqual(parseInline("an *unclosed star", false), [text("an *unclosed star")]);
  assert.deepEqual(parseInline("price is $5*", false), [text("price is $5*")]);
});

test("code spans keep their content literal and need matching backtick runs", () => {
  assert.deepEqual(parseInline("`**not bold**`", false), [{ type: "code", text: "**not bold**" }]);
  assert.deepEqual(parseInline("`` a ` b ``", false), [{ type: "code", text: "a ` b" }]);
  assert.deepEqual(parseInline("`open only", false), [text("`open only")]);
});

test("backslash escapes punctuation", () => {
  assert.deepEqual(parseInline("\\*literal\\* and \\_", false), [text("*literal* and _")]);
});

test("headings, with trailing hashes removed", () => {
  assert.deepEqual(parseMarkdown("# Title\n### Sub ###"), [
    { type: "heading", level: 1, children: [text("Title")] },
    { type: "heading", level: 3, children: [text("Sub")] },
  ]);
  assert.deepEqual(parseMarkdown("#hashtag"), [p(text("#hashtag"))]);
});

test("fenced code blocks keep their text and language; an unclosed fence runs to the end", () => {
  assert.deepEqual(parseMarkdown("```js\nconst a = 1;\n\nconsole.log(a)\n```\nafter"), [
    { type: "code", lang: "js", text: "const a = 1;\n\nconsole.log(a)" },
    p(text("after")),
  ]);
  assert.deepEqual(parseMarkdown("~~~\n**raw**\n~~~"), [{ type: "code", lang: "", text: "**raw**" }]);
  assert.deepEqual(parseMarkdown("```python\nprint('streaming"), [{ type: "code", lang: "python", text: "print('streaming" }]);
});

test("bullet and numbered lists, nested by indentation", () => {
  assert.deepEqual(parseMarkdown("- one\n- two\n  - inner\n- three"), [{
    type: "list", ordered: false, start: 1, items: [
      [p(text("one"))],
      [p(text("two")), { type: "list", ordered: false, start: 1, items: [[p(text("inner"))]] }],
      [p(text("three"))],
    ],
  }]);
  assert.deepEqual(parseMarkdown("3. third\n4. fourth"), [{ type: "list", ordered: true, start: 3, items: [[p(text("third"))], [p(text("fourth"))]] }]);
  // Blank lines between items keep one list.
  assert.equal(parseMarkdown("1. a\n\n2. b").length, 1);
  // A different bullet character starts a new list.
  assert.equal(parseMarkdown("- a\n+ b").length, 2);
});

test("a list item can hold a code block", () => {
  const [list] = parseMarkdown("1. Run this:\n\n   ```sh\n   npm test\n   ```\n2. Done");
  assert.equal(list.items.length, 2);
  assert.deepEqual(list.items[0][1], { type: "code", lang: "sh", text: "npm test" });
});

test("a paragraph is only interrupted by a numbered list that starts at 1", () => {
  assert.deepEqual(parseMarkdown("In\n2026. was busy"), [p(text("In"), { type: "br" }, text("2026. was busy"))]);
  assert.equal(parseMarkdown("Steps:\n1. first")[1].type, "list");
  assert.equal(parseMarkdown("Items:\n- first")[1].type, "list");
});

test("block quotes and horizontal rules", () => {
  assert.deepEqual(parseMarkdown("> quoted *text*\n> more\n\n---"), [
    { type: "blockquote", children: [p(text("quoted "), { type: "em", children: [text("text")] }, { type: "br" }, text("more"))] },
    { type: "hr" },
  ]);
});

test("tables with alignment, escaped pipes and short rows", () => {
  const [table] = parseMarkdown("| Name | Price |\n|:-----|------:|\n| Tea \\| herbal | **3** |\n| Coffee |");
  assert.equal(table.type, "table");
  assert.deepEqual(table.align, ["left", "right"]);
  assert.deepEqual(table.header, [[text("Name")], [text("Price")]]);
  assert.deepEqual(table.rows[0], [[text("Tea | herbal")], [{ type: "strong", children: [text("3")] }]]);
  assert.deepEqual(table.rows[1], [[text("Coffee")], []]);
  // A pipe without a delimiter row is just text.
  assert.equal(parseMarkdown("a | b")[0].type, "paragraph");
});

test("links: markdown, autolinks and bare URLs", () => {
  assert.deepEqual(parseInline("[the docs](https://example.com/a_b?x=1 \"Title\")", false), [{ type: "link", href: "https://example.com/a_b?x=1", children: [text("the docs")] }]);
  assert.deepEqual(parseInline("<https://example.com>", false), [{ type: "link", href: "https://example.com", children: [text("https://example.com")] }]);
  assert.deepEqual(parseInline("See https://example.com/page.", false), [text("See "), { type: "link", href: "https://example.com/page", children: [text("https://example.com/page")] }, text(".")]);
  assert.deepEqual(parseInline("(https://en.wikipedia.org/wiki/Foo_(bar))", false), [text("("), { type: "link", href: "https://en.wikipedia.org/wiki/Foo_(bar)", children: [text("https://en.wikipedia.org/wiki/Foo_(bar)")] }, text(")")]);
  assert.deepEqual(parseInline("[mail](mailto:hi@example.com)", false), [{ type: "link", href: "mailto:hi@example.com", children: [text("mail")] }]);
  // Bare URLs do not start mid-word.
  assert.deepEqual(parseInline("xhttps://example.com", false), [text("xhttps://example.com")]);
});

test("unsafe links lose their target and keep only the label", () => {
  for (const href of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", " javascript:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "/relative", "//evil.example", "file:///etc/passwd"]) {
    assert.deepEqual(parseInline(`[click](${href})`, false), [text("click")], href);
  }
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("https://example.com"), "https://example.com");
  assert.equal(safeHref("https://exa mple.com"), null);
  assert.equal(safeHref("https://x.example/\"onmouseover=\"alert(1)"), null);
});

test("links do not nest, and link labels can hold formatting", () => {
  assert.deepEqual(parseInline("[**bold** https://inner.example](https://outer.example)", false), [
    { type: "link", href: "https://outer.example", children: [{ type: "strong", children: [text("bold")] }, text(" https://inner.example")] },
  ]);
});

test("raw HTML stays literal text", () => {
  const blocks = parseMarkdown("<img src=x onerror=alert(1)> <script>alert(1)</script>");
  assert.deepEqual(blocks, [p(text("<img src=x onerror=alert(1)> <script>alert(1)</script>"))]);
});

test("very long input is cut and the rest shown as plain text", () => {
  const long = "*".repeat(MARKDOWN_MAX_LENGTH + 10);
  const started = Date.now();
  const blocks = parseMarkdown(long);
  assert.ok(Date.now() - started < 2000, "parsing took too long");
  assert.equal(blocks[blocks.length - 1].children[0].text, "*".repeat(10));
});

test("pathological input stays fast", () => {
  const cases = ["*a ".repeat(5000), "[".repeat(5000), "`".repeat(5000), "_a_ ".repeat(5000), "> ".repeat(2000) + "x", "- ".repeat(500) + "x", "**".repeat(5000)];
  for (const input of cases) {
    const started = Date.now();
    parseMarkdown(input);
    assert.ok(Date.now() - started < 1500, `slow on ${input.slice(0, 12)}…`);
  }
});

test("deep nesting is flattened instead of recursing without limit", () => {
  const blocks = parseMarkdown("> ".repeat(50) + "deep");
  let depth = 0;
  let node = blocks[0];
  while (node && node.type === "blockquote") { depth++; node = node.children[0]; }
  assert.ok(depth <= 6);
});

test("inlineText gives the plain text of a tree", () => {
  assert.equal(inlineText(parseInline("**a** `b` [c](https://x.example)\nd", false)), "a b c\nd");
});

test("a closing parenthesis after a URL in parentheses is not part of the link", () => {
  assert.deepEqual(parseInline("(see https://example.com/page)", false), [text("(see "), { type: "link", href: "https://example.com/page", children: [text("https://example.com/page")] }, text(")")]);
});
