import test from "node:test";
import assert from "node:assert/strict";
import { installFakeMongo } from "./fake-mongo.mjs";

process.env.CREDENTIALS_ENCRYPTION_KEY = "y".repeat(40);
installFakeMongo({ workspaces: ["ws-an", "ws-other"] });
const { buildRunTrace, dottedOrderPart, langfuseIngestionBody, langsmithBatchBody, analyticsHostAllowed, MAX_TRACE_TEXT } = await import("../src/lib/agentflow/analytics.ts");
const { flowConfigSchema } = await import("../src/lib/agentflow/flow-config.ts");
const analytics = await import("../src/lib/server/analytics.ts");
const { createCredential } = await import("../src/lib/server/workspace-resources.ts");
const { createFlow, updateFlowConfig } = await import("../src/lib/server/flows.ts");
const { predictionRequestSchema, prepareFlowRun } = await import("../src/lib/server/flow-runner.ts");

const sent = [];
let reply = () => new Response("{}", { status: 200 });
analytics.analyticsDeps.fetch = async (url, init) => { sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return reply(url); };
const waitFor = async (check) => { for (let i = 0; i < 100 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); };

let ids = 0;
const nextId = () => `id-${++ids}`;
const T0 = new Date("2026-11-15T10:00:00.000Z");
const run = (overrides = {}) => ({
  flowId: "f1", flowName: "Support", executionId: "e1", chatId: "c1", sessionId: "s1", question: "Hi", answer: "Hello",
  status: "FINISHED", startedAt: T0, endedAt: new Date(T0.getTime() + 2000), categories: ["Support"], chatType: "EXTERNAL",
  executed: [
    { nodeId: "start_0", nodeType: "start", label: "Start", status: "FINISHED", startedAt: "2026-11-15T10:00:00.100Z", elapsedMs: 5 },
    { nodeId: "agent_0", nodeType: "agent", label: "Agent", status: "ERROR", input: "Hi", error: "boom", startedAt: "2026-11-15T10:00:00.200Z", elapsedMs: 3000, usedTools: ["search"] },
    { nodeId: "reply_0", nodeType: "directReply", label: "", status: "FINISHED", output: "x".repeat(MAX_TRACE_TEXT + 10) },
  ],
  ...overrides,
});

test("a run becomes a trace with a span per step, timed and capped", () => {
  const trace = buildRunTrace(run(), nextId);
  assert.equal(trace.spans.length, 3);
  assert.deepEqual(trace.tags, ["agent-creator", "external", "Support"]);
  assert.equal(trace.spans[1].metadata.tools, "search");
  // A step without timing starts with the run; the trace stretches to cover a step that ran past the end.
  assert.equal(trace.spans[2].startTime.getTime(), T0.getTime());
  assert.equal(trace.spans[2].name, "directReply");
  assert.ok(trace.spans[2].output.endsWith("… [cut]"));
  assert.equal(trace.endTime.toISOString(), "2026-11-15T10:00:03.200Z");
});

test("Langfuse gets a trace-create and a span-create per step, failed steps at ERROR level", () => {
  const trace = buildRunTrace(run(), nextId);
  const { batch } = langfuseIngestionBody(trace, { release: "v2" }, nextId);
  assert.deepEqual(batch.map((event) => event.type), ["trace-create", "span-create", "span-create", "span-create"]);
  assert.equal(batch[0].body.release, "v2");
  assert.equal(batch[0].body.sessionId, "s1");
  assert.equal(batch[2].body.traceId, trace.id);
  assert.equal(batch[2].body.level, "ERROR");
  assert.equal(batch[2].body.statusMessage, "boom");
  assert.equal(new Set(batch.map((event) => event.id)).size, batch.length);
});

test("LangSmith gets a root run and child runs whose order keys sort after it", () => {
  assert.equal(dottedOrderPart(new Date("2026-11-15T10:00:00.123Z"), "abc"), "20261115T100000123000Zabc");
  const trace = buildRunTrace(run(), nextId);
  const { post } = langsmithBatchBody(trace, { project: "support-bot" });
  assert.equal(post.length, 4);
  assert.equal(post[0].session_name, "support-bot");
  for (const child of post.slice(1)) {
    assert.equal(child.parent_run_id, trace.id);
    assert.ok(child.dotted_order.startsWith(`${post[0].dotted_order}.`));
  }
  const agent = post.find((item) => item.name === "Agent");
  assert.equal(agent.run_type, "llm");
  assert.equal(agent.error, "boom");
  assert.equal(langsmithBatchBody(trace).post[0].session_name, "default");
});

test("cloud hosts are allowed; other hosts only when listed", () => {
  assert.equal(analyticsHostAllowed("langfuse", "cloud.langfuse.com", []), true);
  assert.equal(analyticsHostAllowed("langsmith", "eu.api.smith.langchain.com", []), true);
  assert.equal(analyticsHostAllowed("langfuse", "langfuse.internal.example", []), false);
  assert.equal(analyticsHostAllowed("langfuse", "langfuse.internal.example", ["Langfuse.Internal.Example"]), true);
  assert.equal(analyticsHostAllowed("langfuse", "api.smith.langchain.com", []), false);
});

const langfuse = await createCredential("ws-an", { name: "LF", provider: "langfuse", fields: { publicKey: "pk-lf-1", secretKey: "sk-lf-1" } });
const langsmith = await createCredential("ws-an", { name: "LS", provider: "langsmith", fields: { apiKey: "lsv2-1", endpoint: "https://eu.api.smith.langchain.com/" } });
const selfHosted = await createCredential("ws-an", { name: "Own", provider: "langfuse", fields: { publicKey: "pk", secretKey: "sk", baseUrl: "https://lf.example.org" } });

test("analytics credentials need https addresses", async () => {
  await assert.rejects(createCredential("ws-an", { name: "Bad", provider: "langfuse", fields: { publicKey: "pk", secretKey: "sk", baseUrl: "http://lf.example.org" } }), /https:\/\//);
  assert.equal(langsmith.publicFields.endpoint, "https://eu.api.smith.langchain.com");
});

const settings = (change) => flowConfigSchema.parse({ analytics: change }).analytics;

test("traces go to each enabled provider with its auth, and results are recorded", async () => {
  sent.length = 0;
  const config = flowConfigSchema.parse({ analytics: { langfuse: { enabled: true, credentialId: langfuse.id }, langsmith: { enabled: true, credentialId: langsmith.id, project: "p1" } } });
  await analytics.sendRunAnalytics("ws-an", "flow-x", config, buildRunTrace(run()));
  const lf = sent.find((item) => item.url.startsWith("https://cloud.langfuse.com/api/public/ingestion"));
  const ls = sent.find((item) => item.url === "https://eu.api.smith.langchain.com/runs/batch");
  assert.equal(lf.headers.Authorization, `Basic ${Buffer.from("pk-lf-1:sk-lf-1").toString("base64")}`);
  assert.equal(ls.headers["x-api-key"], "lsv2-1");
  assert.equal(ls.body.post[0].session_name, "p1");
  const status = await analytics.analyticsStatus("ws-an", "flow-x");
  assert.deepEqual(status.map((item) => [item.provider, item.ok]).sort(), [["langfuse", true], ["langsmith", true]]);
});

test("a refused key, a 207 with errors and an unlisted host are recorded as failures, never thrown", async () => {
  reply = () => new Response("nope", { status: 401 });
  await analytics.sendRunAnalytics("ws-an", "flow-y", flowConfigSchema.parse({ analytics: { langfuse: { enabled: true, credentialId: langfuse.id } } }), buildRunTrace(run()));
  assert.match((await analytics.analyticsStatus("ws-an", "flow-y"))[0].message, /refused the keys/);

  reply = () => Response.json({ successes: [], errors: [{ id: "1", status: 400, message: "bad span" }] }, { status: 207 });
  await assert.rejects(analytics.sendTrace("ws-an", "langfuse", settings({ langfuse: { enabled: true, credentialId: langfuse.id } }).langfuse, buildRunTrace(run())), /rejected 1 event: bad span/);

  reply = () => new Response("{}", { status: 200 });
  sent.length = 0;
  await assert.rejects(analytics.sendTrace("ws-an", "langfuse", settings({ langfuse: { enabled: true, credentialId: selfHosted.id } }).langfuse, buildRunTrace(run())), /OUTBOUND_ALLOWED_HOSTS/);
  assert.equal(sent.length, 0);
  process.env.OUTBOUND_ALLOWED_HOSTS = "lf.example.org";
  await analytics.sendTrace("ws-an", "langfuse", settings({ langfuse: { enabled: true, credentialId: selfHosted.id } }).langfuse, buildRunTrace(run()));
  assert.equal(sent[0].url, "https://lf.example.org/api/public/ingestion");
  delete process.env.OUTBOUND_ALLOWED_HOSTS;

  // A credential of another kind, or from another workspace, is not used.
  await assert.rejects(analytics.sendTrace("ws-an", "langsmith", settings({ langsmith: { enabled: true, credentialId: langfuse.id } }).langsmith, buildRunTrace(run())), /not a LangSmith credential/);
  await assert.rejects(analytics.sendTrace("ws-other", "langfuse", settings({ langfuse: { enabled: true, credentialId: langfuse.id } }).langfuse, buildRunTrace(run())), /no longer exists/);
});

const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { label: id, nodeType, config } });
const replyFlow = { nodes: [node("start-1", "start"), node("reply-1", "directReply", { message: "Hello there" })], edges: [{ id: "e1", source: "start-1", target: "reply-1" }] };

test("saving a flow's configuration checks the analytics credentials", async () => {
  const flow = await createFlow("ws-an", { name: "Cfg", flowData: replyFlow });
  await assert.rejects(updateFlowConfig("ws-an", flow.id, { analytics: { langfuse: { enabled: true } } }), /Choose a Langfuse credential/);
  await assert.rejects(updateFlowConfig("ws-an", flow.id, { analytics: { langfuse: { enabled: true, credentialId: langsmith.id } } }), /Langfuse credential no longer exists/);
  const saved = await updateFlowConfig("ws-an", flow.id, { analytics: { langfuse: { enabled: true, credentialId: langfuse.id, release: "r1" } } });
  assert.equal(saved.analytics.langfuse.release, "r1");
  // Off needs no credential.
  await updateFlowConfig("ws-an", flow.id, { analytics: { langsmith: { enabled: false } } });
});

test("a finished run is traced in the background; with analytics off nothing is sent", async () => {
  sent.length = 0;
  reply = () => new Response("{}", { status: 200 });
  const flow = { id: "flow-run", name: "Runner", categories: ["Demo"], flowData: replyFlow };
  const on = flowConfigSchema.parse({ analytics: { langfuse: { enabled: true, credentialId: langfuse.id } } });
  const result = await (await prepareFlowRun({ flow, config: on, workspaceId: "ws-an", internal: false, corsHeaders: {} }, predictionRequestSchema.parse({ question: "Hi" }))).run();
  assert.equal(result.text, "Hello there");
  await waitFor(() => sent.length > 0);
  const { batch } = sent[0].body;
  assert.equal(batch[0].body.name, "Runner");
  assert.equal(batch[0].body.output, "Hello there");
  assert.deepEqual(batch[0].body.tags, ["agent-creator", "external", "Demo"]);
  assert.deepEqual(batch.slice(1).map((event) => event.body.name), ["start-1", "reply-1"]);

  sent.length = 0;
  await (await prepareFlowRun({ flow, config: flowConfigSchema.parse({}), workspaceId: "ws-an", internal: false, corsHeaders: {} }, predictionRequestSchema.parse({ question: "Hi" }))).run();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sent.length, 0);
});

test("a provider that is down does not affect the run", async () => {
  reply = () => { throw new Error("connect ECONNREFUSED"); };
  const flow = { id: "flow-down", name: "Down", flowData: replyFlow };
  const on = flowConfigSchema.parse({ analytics: { langfuse: { enabled: true, credentialId: langfuse.id } } });
  const result = await (await prepareFlowRun({ flow, config: on, workspaceId: "ws-an", internal: false, corsHeaders: {} }, predictionRequestSchema.parse({ question: "Hi" }))).run();
  assert.equal(result.text, "Hello there");
  let status = [];
  for (let i = 0; i < 100 && !status.length; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    status = await analytics.analyticsStatus("ws-an", "flow-down");
  }
  assert.match(status[0].message, /Could not reach Langfuse: connect ECONNREFUSED/);
});
