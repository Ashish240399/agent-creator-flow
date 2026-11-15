import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const jobs = await import("../src/lib/server/jobs.ts");

const calls = [];
jobs.registerJobHandler("test.ok", async (payload) => { calls.push(payload.n); return { doubled: payload.n * 2 }; });
jobs.registerJobHandler("test.flaky", async (payload, context) => { calls.push(context.job.attempts); if (context.job.attempts < 2) throw new Error("not yet"); return "ok"; });
jobs.registerJobHandler("test.fail", async (_payload, context) => { calls.push(context.finalAttempt); throw new Error("always"); });

test("jobs run oldest first, record their result, and are claimed once", async () => {
  collections.clear(); calls.length = 0;
  const first = await jobs.enqueueJob("test.ok", "ws", { n: 1 });
  await jobs.enqueueJob("test.ok", "ws", { n: 2 });
  assert.equal(await jobs.hasPendingJobs("ws", "test.ok"), true);
  const [a, b] = await Promise.all([jobs.runJobs(), jobs.runJobs()]);
  assert.equal(a.done + b.done, 2, "two workers at once still run each job once");
  assert.deepEqual(calls.sort(), [1, 2]);
  assert.deepEqual((await jobs.getJob("ws", first.id)).result, { doubled: 2 });
  assert.equal(await jobs.getJob("other-workspace", first.id), null);
  assert.equal(await jobs.hasPendingJobs("ws"), false);
});

test("a failing job retries with backoff and succeeds; another gives up after its attempts", async () => {
  collections.clear(); calls.length = 0;
  let clock = Date.now();
  const now = () => new Date(clock);
  const flaky = await jobs.enqueueJob("test.flaky", "ws", {});
  const failing = await jobs.enqueueJob("test.fail", "ws", {}, { maxAttempts: 2 });
  clock = Date.now(); // after enqueueing, so both jobs are due even when the machine is slow
  assert.deepEqual(await jobs.runJobs({ now }), { done: 0, retried: 2, failed: 0 });
  assert.equal((await jobs.getJob("ws", flaky.id)).lastError, "not yet");
  clock += 16_000;
  assert.deepEqual(await jobs.runJobs({ now }), { done: 1, retried: 0, failed: 1 });
  assert.equal((await jobs.getJob("ws", flaky.id)).status, "done");
  const failed = await jobs.getJob("ws", failing.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.attempts, 2);
  assert.ok(failed.finishedAt, "finished jobs expire after a week");
  assert.deepEqual(calls.filter((item) => typeof item === "boolean"), [false, true], "the handler knows its last attempt");
});

test("a job whose worker was cut off is picked up again once its lease runs out", async () => {
  collections.clear(); calls.length = 0;
  let clock = Date.now();
  const now = () => new Date(clock);
  const job = await jobs.enqueueJob("test.ok", "ws", { n: 5 });
  // A worker claimed it and then died.
  const record = collections.get("jobs").docs[0];
  Object.assign(record, { status: "running", attempts: 1, leaseUntil: new Date(clock + jobs.LEASE_MS) });
  assert.deepEqual(await jobs.runJobs({ now }), { done: 0, retried: 0, failed: 0 }, "a live lease is left alone");
  clock += jobs.LEASE_MS + 1000;
  assert.deepEqual(await jobs.runJobs({ now }), { done: 1, retried: 0, failed: 0 });
  assert.equal((await jobs.getJob("ws", job.id)).attempts, 2);
});

test("an unknown job type fails rather than looping", async () => {
  collections.clear();
  await jobs.enqueueJob("test.nobody", "ws", {}, { maxAttempts: 1 });
  assert.deepEqual(await jobs.runJobs(), { done: 0, retried: 0, failed: 1 });
  assert.match(collections.get("jobs").docs[0].lastError, /No handler/);
});
