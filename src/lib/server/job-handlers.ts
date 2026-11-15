import "server-only";

// What each queued job does. Import this module wherever jobs are run, so every handler is registered.

import { markLoaderFailed, markLoaderSyncing, processLoader, PROCESS_LOADER_JOB, refreshDocumentStore, REFRESH_STORE_JOB } from "@/lib/server/document-stores";
import { AppError } from "@/lib/server/errors";
import { registerJobHandler, runJobs } from "@/lib/server/jobs";

registerJobHandler(PROCESS_LOADER_JOB, async (payload, { job, finalAttempt }) => {
  const storeId = String(payload.storeId);
  const documentId = String(payload.documentId);
  const action = payload.action === "refresh" || payload.action === "api" ? payload.action : "process";
  try {
    // Runs from the saved source and settings, so a second attempt does the same work; unchanged chunks are skipped.
    const { counts } = await processLoader(job.workspaceId, storeId, undefined, {}, documentId, action);
    return counts;
  } catch (error) {
    const message = error instanceof AppError ? error.message : "Processing failed";
    // The page shows ERROR only once the job has given up; before that it keeps saying Processing.
    if (finalAttempt) await markLoaderFailed(job.workspaceId, storeId, documentId, message);
    else await markLoaderSyncing(job.workspaceId, storeId, documentId);
    throw error;
  }
});

registerJobHandler(REFRESH_STORE_JOB, async (payload, { job }) => {
  // Each loader's own failure is recorded on it; the refresh job itself only fails if the store is gone.
  return refreshDocumentStore(job.workspaceId, String(payload.storeId));
});

export { runJobs };
