import "server-only";

// Queue mode (Phase 4): a durable job queue in MongoDB, so long work survives a function being cut off. A worker
// claims one job at a time with a lease; if the worker dies, the lease runs out and another worker picks the job up
// again, up to its attempt limit, with backoff. Workers run after a job is enqueued (Next's `after`), when a page
// that waits on jobs polls, and from Vercel Cron (/api/internal/jobs) as a safety net.

import { randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/server/mongo";

export type JobStatus = "queued" | "running" | "done" | "failed";

export type JobRecord<P = Record<string, unknown>> = {
  id: string;
  type: string;
  workspaceId: string;
  payload: P;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: Date;
  leaseUntil?: Date;
  lastError?: string;
  result?: unknown;
  createdAt: Date;
  updatedAt: Date;
  finishedAt?: Date;
};

export type JobContext = {
  job: JobRecord;
  /** True on the last attempt: a failure now is final, so the handler can record it for people to see. */
  finalAttempt: boolean;
};

export type JobHandler = (payload: Record<string, unknown>, context: JobContext) => Promise<unknown>;

/** Longer than a function may run (300 s), so a live worker's job is never taken from it. */
export const LEASE_MS = 6 * 60_000;
const BACKOFF_MS = [15_000, 60_000, 5 * 60_000];
const KEEP_FINISHED_MS = 7 * 24 * 60 * 60_000;

const handlers = new Map<string, JobHandler>();

/** Registers what a job type does. Modules that enqueue a type register its handler when they load. */
export function registerJobHandler(type: string, handler: JobHandler): void {
  handlers.set(type, handler);
}

let indexes: Promise<void> | undefined;
async function collection() {
  const jobs = (await getDatabase()).collection<JobRecord>("jobs");
  indexes ??= Promise.all([
    jobs.createIndex({ id: 1 }, { unique: true }),
    jobs.createIndex({ status: 1, runAfter: 1, createdAt: 1 }),
    jobs.createIndex({ workspaceId: 1, type: 1, createdAt: -1 }),
    // Finished jobs are deleted a week after they finish.
    jobs.createIndex({ finishedAt: 1 }, { expireAfterSeconds: KEEP_FINISHED_MS / 1000 }),
  ]).then(() => undefined);
  await indexes;
  return jobs;
}

/** `delayMs` holds the job back, for example to wait until a stopped worker's lease on some work runs out. */
export async function enqueueJob(type: string, workspaceId: string, payload: Record<string, unknown>, options: { maxAttempts?: number; delayMs?: number } = {}): Promise<JobRecord> {
  const now = new Date();
  const runAfter = new Date(now.getTime() + Math.max(0, options.delayMs ?? 0));
  const job: JobRecord = { id: randomUUID(), type, workspaceId, payload, status: "queued", attempts: 0, maxAttempts: Math.max(1, Math.min(10, options.maxAttempts ?? 3)), runAfter, createdAt: now, updatedAt: now };
  await (await collection()).insertOne(job);
  return job;
}

export async function getJob(workspaceId: string, id: string): Promise<JobRecord | null> {
  return (await collection()).findOne({ workspaceId, id }, { projection: { _id: 0 } });
}

/** Takes the oldest job that is due, or one whose worker stopped (expired lease), and leases it. */
async function claimNext(now: Date): Promise<JobRecord | null> {
  const jobs = await collection();
  return jobs.findOneAndUpdate(
    { $or: [{ status: "queued", runAfter: { $lte: now } }, { status: "running", leaseUntil: { $lt: now } }] },
    { $set: { status: "running", leaseUntil: new Date(now.getTime() + LEASE_MS), updatedAt: now }, $inc: { attempts: 1 } },
    { sort: { createdAt: 1 }, returnDocument: "after", projection: { _id: 0 } },
  );
}

/** Runs one claimed job and records how it ended. */
async function runOne(job: JobRecord): Promise<"done" | "retry" | "failed"> {
  const jobs = await collection();
  const handler = handlers.get(job.type);
  const finalAttempt = job.attempts >= job.maxAttempts;
  try {
    if (!handler) throw new Error(`No handler for job type ${job.type}`);
    const result = await handler(job.payload, { job, finalAttempt });
    await jobs.updateOne({ id: job.id }, { $set: { status: "done", result: result ?? null, updatedAt: new Date(), finishedAt: new Date() }, $unset: { leaseUntil: "", lastError: "" } });
    return "done";
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
    if (finalAttempt) {
      await jobs.updateOne({ id: job.id }, { $set: { status: "failed", lastError: message, updatedAt: new Date(), finishedAt: new Date() }, $unset: { leaseUntil: "" } });
      return "failed";
    }
    const wait = BACKOFF_MS[Math.min(job.attempts - 1, BACKOFF_MS.length - 1)];
    await jobs.updateOne({ id: job.id }, { $set: { status: "queued", lastError: message, runAfter: new Date(Date.now() + wait), updatedAt: new Date() }, $unset: { leaseUntil: "" } });
    return "retry";
  }
}

/**
 * Works through due jobs until none are left or the time budget is spent. Safe to call from many places at once:
 * each job is claimed by exactly one worker.
 */
export async function runJobs(options: { budgetMs?: number; maxJobs?: number; now?: () => Date } = {}): Promise<{ done: number; retried: number; failed: number }> {
  const started = Date.now();
  const budget = options.budgetMs ?? 240_000;
  const now = options.now ?? (() => new Date());
  const counts = { done: 0, retried: 0, failed: 0 };
  for (let ran = 0; ran < (options.maxJobs ?? 100) && Date.now() - started < budget; ran += 1) {
    const job = await claimNext(now());
    if (!job) break;
    const outcome = await runOne(job);
    if (outcome === "done") counts.done += 1;
    else if (outcome === "retry") counts.retried += 1;
    else counts.failed += 1;
  }
  return counts;
}

/** Whether a workspace has unfinished jobs of a type, so a polling page knows to keep the worker going. */
export async function hasPendingJobs(workspaceId: string, type?: string): Promise<boolean> {
  const jobs = await collection();
  return Boolean(await jobs.findOne({ workspaceId, ...(type ? { type } : {}), status: { $in: ["queued", "running"] } }, { projection: { _id: 1 } }));
}
