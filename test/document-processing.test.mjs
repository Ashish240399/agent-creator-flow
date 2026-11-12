import test from "node:test";
import assert from "node:assert/strict";
import { buildChunks, chunkHash, htmlToMarkdown, planRecords, splitText } from "../src/lib/agentflow/document-processing.ts";
import { loaderOptionsSchema } from "../src/lib/agentflow/document-config.ts";

const long = Array.from({ length: 60 }, (_, index) => `Sentence number ${index} explains the refund policy in detail.`).join(" ");

test("every splitter type produces bounded chunks", async () => {
  for (const type of ["recursive", "character", "markdown", "code", "htmlToMarkdown"]) {
    const chunks = await splitText(type === "htmlToMarkdown" ? `<h1>Policy</h1><p>${long}</p>` : long, { type, chunkSize: 300, chunkOverlap: 30, separator: " " });
    assert.ok(chunks.length > 1, `${type} split into several chunks`);
    assert.ok(chunks.every((chunk) => chunk.length <= 300), `${type} respects the size`);
  }
  const tokens = await splitText(long, { type: "token", chunkSize: 50, chunkOverlap: 5 });
  assert.ok(tokens.length > 5);
});

test("HTML to Markdown keeps headings and drops scripts", () => {
  const markdown = htmlToMarkdown("<h2>Returns</h2><script>alert(1)</script><p>Within <strong>30</strong> days.</p>");
  assert.match(markdown, /## Returns/);
  assert.match(markdown, /\*\*30\*\*/);
  assert.doesNotMatch(markdown, /alert/);
});

test("chunks carry default and custom metadata, and keys can be omitted", async () => {
  const options = loaderOptionsSchema.parse({ splitter: { type: "recursive", chunkSize: 300, chunkOverlap: 0 }, metadata: { team: "support" }, omitMetadataKeys: ["loader"] });
  const chunks = await buildChunks(long, { name: "policy.pdf", loader: "file" }, options);
  assert.deepEqual(chunks[0].metadata, { source: "policy.pdf", chunk: 1, team: "support" });
  const bare = await buildChunks(long, { name: "policy.pdf", loader: "file" }, { ...options, omitMetadataKeys: ["*"] });
  assert.deepEqual(bare[0].metadata, { team: "support" });
});

test("record manager skips unchanged chunks and removes stale ones", () => {
  const make = (text) => ({ text, metadata: { source: "a" }, hash: chunkHash(text, { source: "a" }) });
  const first = [make("one"), make("two"), make("three")];
  const initial = planRecords([], first, "incremental");
  assert.equal(initial.add.length, 3);
  assert.equal(initial.skipped, 0);

  const second = [make("one"), make("two changed"), make("three")];
  const plan = planRecords(first.map((chunk) => chunk.hash), second, "incremental");
  assert.deepEqual(plan.add.map((chunk) => chunk.text), ["two changed"]);
  assert.equal(plan.skipped, 2);
  assert.deepEqual(plan.deleteHashes, [first[1].hash]);

  const keepAll = planRecords(first.map((chunk) => chunk.hash), second, "none");
  assert.deepEqual(keepAll.deleteHashes, []);
  // The chunk position is not part of the hash, so reordering does not re-embed.
  assert.equal(chunkHash("x", { source: "a", chunk: 1 }), chunkHash("x", { source: "a", chunk: 9 }));
});

test("loader options reject an overlap at or above the chunk size", () => {
  assert.throws(() => loaderOptionsSchema.parse({ splitter: { type: "recursive", chunkSize: 200, chunkOverlap: 200 } }), /overlap/i);
});
