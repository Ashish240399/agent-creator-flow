import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const stores = await import("../src/lib/server/document-stores.ts");
const { runJobs } = await import("../src/lib/server/job-handlers.ts");

const text = "First paragraph about refunds.\n\nSecond paragraph about shipping times and tracking.";

async function store() {
  collections.clear();
  return stores.createDocumentStore("ws", { name: "Help", description: "", semantic: false });
}

test("a loader is split in the request, then a queued job saves it: SYNCING, then SYNC with counts", async () => {
  const created = await store();
  const { document, jobId } = await stores.processLoaderInBackground("ws", created.id, { loader: "text", name: "faq.txt", text }, { splitter: { type: "recursive", chunkSize: 100, chunkOverlap: 0 } });
  assert.equal(document.status, "SYNCING");
  assert.ok(jobId);
  assert.equal((await stores.listStoreDocuments("ws", created.id))[0].status, "SYNCING");
  assert.equal(collections.get("document_chunks")?.docs.length ?? 0, 0, "no chunks before the job runs");

  assert.deepEqual(await runJobs(), { done: 1, retried: 0, failed: 0 });
  const [done] = await stores.listStoreDocuments("ws", created.id);
  assert.equal(done.status, "SYNC");
  assert.ok(done.chunkCount > 0);
  assert.equal(done.lastResult.added, done.chunkCount);
  assert.equal((await stores.getDocumentStore("ws", created.id)).chunkCount, done.chunkCount);
  assert.equal(collections.get("jobs").docs[0].status, "done");
});

test("a bad source still fails the request itself, and nothing is queued", async () => {
  const created = await store();
  await assert.rejects(stores.processLoaderInBackground("ws", created.id, undefined, {}), /Choose a file, page or text/);
  assert.equal(collections.get("jobs")?.docs.length ?? 0, 0);
});

test("a job whose store is gone retries, stays Processing, and is marked failed on its last attempt", async () => {
  const created = await store();
  const { document } = await stores.processLoaderInBackground("ws", created.id, { loader: "text", name: "faq.txt", text }, {});
  // The store disappears before the job runs (as if deleted mid-way).
  collections.get("document_stores").docs.length = 0;
  let clock = Date.now();
  const now = () => new Date(clock);
  assert.deepEqual(await runJobs({ now }), { done: 0, retried: 1, failed: 0 });
  const doc = () => collections.get("store_documents").docs.find((item) => item.id === document.id);
  assert.equal(doc().status, "SYNCING", "between attempts the loader still shows as processing");
  assert.deepEqual(await runJobs({ now }), { done: 0, retried: 0, failed: 0 }, "a retry waits for its backoff");
  clock += 16_000;
  assert.deepEqual(await runJobs({ now }), { done: 0, retried: 1, failed: 0 });
  clock += 61_000;
  assert.deepEqual(await runJobs({ now }), { done: 0, retried: 0, failed: 1 });
  assert.equal(doc().status, "ERROR");
  assert.match(doc().error, /not found/i);
});

test("refresh marks every loader SYNCING at once and re-runs them in one job", async () => {
  const created = await store();
  await stores.processLoaderInBackground("ws", created.id, { loader: "text", name: "a.txt", text }, {});
  await stores.processLoaderInBackground("ws", created.id, { loader: "text", name: "b.txt", text: "Something else entirely." }, {});
  await runJobs();
  const { started, jobId } = await stores.startRefresh("ws", created.id);
  assert.equal(started, 2);
  assert.ok(jobId);
  assert.ok((await stores.listStoreDocuments("ws", created.id)).every((item) => item.status === "SYNCING"));
  await runJobs();
  const after = await stores.listStoreDocuments("ws", created.id);
  assert.ok(after.every((item) => item.status === "SYNC"));
  assert.ok(after.every((item) => item.lastResult.skipped === item.chunkCount), "unchanged chunks are skipped");
});
