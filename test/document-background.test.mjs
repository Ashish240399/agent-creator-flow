import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const stores = await import("../src/lib/server/document-stores.ts");

/** Collects background tasks so the test decides when they run, as `after` would after the response. */
function queue() {
  const tasks = [];
  return { run: (task) => tasks.push(task), flush: async () => { while (tasks.length) await tasks.shift()(); }, get size() { return tasks.length; } };
}

const text = "First paragraph about refunds.\n\nSecond paragraph about shipping times and tracking.";

async function store() {
  collections.clear();
  return stores.createDocumentStore("ws", { name: "Help", description: "", semantic: false });
}

test("a loader is split in the request, then saved in the background: SYNCING, then SYNC with counts", async () => {
  const created = await store();
  const background = queue();
  const { document } = await stores.processLoaderInBackground(background.run, "ws", created.id, { loader: "text", name: "faq.txt", text }, { splitter: { type: "recursive", chunkSize: 100, chunkOverlap: 0 } });
  assert.equal(document.status, "SYNCING");
  assert.equal(background.size, 1);
  assert.equal((await stores.listStoreDocuments("ws", created.id))[0].status, "SYNCING");
  assert.equal(collections.get("document_chunks")?.docs.length ?? 0, 0, "no chunks before the background work runs");

  await background.flush();
  const [done] = await stores.listStoreDocuments("ws", created.id);
  assert.equal(done.status, "SYNC");
  assert.ok(done.chunkCount > 0);
  assert.equal(done.lastResult.added, done.chunkCount);
  assert.equal((await stores.getDocumentStore("ws", created.id)).chunkCount, done.chunkCount);
});

test("a bad source still fails the request itself, before anything is queued", async () => {
  const created = await store();
  const background = queue();
  await assert.rejects(stores.processLoaderInBackground(background.run, "ws", created.id, undefined, {}), /Choose a file, page or text/);
  assert.equal(background.size, 0);
});

test("a loader cut off mid-way shows as an error after a while", async () => {
  const created = await store();
  const background = queue();
  const { document } = await stores.processLoaderInBackground(background.run, "ws", created.id, { loader: "text", name: "faq.txt", text }, {});
  // The function was stopped: the task never runs, and the clock moves on.
  const docs = collections.get("document_store_documents") ?? [...collections.values()].find((item) => item.docs.some((doc) => doc.id === document.id));
  const stored = docs.docs.find((doc) => doc.id === document.id);
  stored.updatedAt = new Date(Date.now() - stores.STALE_SYNC_MS - 1000);
  const [listed] = await stores.listStoreDocuments("ws", created.id);
  assert.equal(listed.status, "ERROR");
  assert.match(listed.error, /stopped before it finished/);
  assert.equal(stored.status, "ERROR", "and it is saved that way");
});

test("refresh marks every loader SYNCING at once and re-runs them in the background", async () => {
  const created = await store();
  const first = queue();
  await stores.processLoaderInBackground(first.run, "ws", created.id, { loader: "text", name: "a.txt", text }, {});
  await stores.processLoaderInBackground(first.run, "ws", created.id, { loader: "text", name: "b.txt", text: "Something else entirely." }, {});
  await first.flush();
  const background = queue();
  assert.deepEqual(await stores.startRefresh("ws", created.id, background.run), { started: 2 });
  assert.ok((await stores.listStoreDocuments("ws", created.id)).every((item) => item.status === "SYNCING"));
  await background.flush();
  const after = await stores.listStoreDocuments("ws", created.id);
  assert.ok(after.every((item) => item.status === "SYNC"));
  assert.ok(after.every((item) => item.lastResult.skipped === item.chunkCount), "unchanged chunks are skipped");
});
