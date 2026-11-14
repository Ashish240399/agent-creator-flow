import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

const collections = installFakeMongo();
const { startExecution, pauseExecution, getExecution, stopExecution, finishExecution } = await import("../src/lib/server/executions.ts");

const start = (workspaceId = "ws-a") => startExecution({ workspaceId, agentflowId: "flow-1", sessionId: "s", chatId: "c" });
const action = { id: "act-1", type: "humanInput", message: "Approve?", feedback: true, buttons: [], nodeId: "h", label: "h" };
const resume = { checkpoint: { executed: [], state: {} } };

test("stopping a run that waits for approval ends it and drops what it needed to resume", async () => {
  const run = await start();
  await pauseExecution("ws-a", run.id, action, resume);
  assert.deepEqual(await stopExecution("ws-a", run.id), { state: "TERMINATED" });
  const stored = collections.get("executions").docs.find((doc) => doc.id === run.id);
  assert.equal(stored.state, "TERMINATED");
  assert.equal(stored.resume, undefined);
  assert.equal(stored.action, undefined);
  assert.ok(stored.stoppedDate);
});

test("stopping a running run flags it for the instance running it", async () => {
  const run = await start();
  assert.deepEqual(await stopExecution("ws-a", run.id), { state: "STOPPING" });
  assert.equal(collections.get("executions").docs.find((doc) => doc.id === run.id).abortRequested, true);
});

test("a finished run cannot be stopped, and another workspace cannot stop or see a run", async () => {
  const run = await start();
  await finishExecution("ws-a", run.id, "FINISHED");
  await assert.rejects(stopExecution("ws-a", run.id), { status: 409, message: "This run has already ended" });
  const other = await start();
  await assert.rejects(stopExecution("ws-b", other.id), { status: 404 });
  await assert.rejects(getExecution("ws-b", other.id), { status: 404 });
  assert.equal(collections.get("executions").docs.find((doc) => doc.id === other.id).state, "INPROGRESS");
});
