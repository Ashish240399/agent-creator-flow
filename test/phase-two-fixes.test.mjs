import test from "node:test";
import assert from "node:assert/strict";
import { AIMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import { normalizeStructuredOutput, runAgentflow } from "../src/lib/agentflow/engine.ts";
import { extractFileText } from "../src/lib/server/document-stores.ts";
import { runtimeVariableAllowed } from "../src/lib/server/workspace-resources.ts";

/** A minimal one-page PDF with a correct cross-reference table. */
function tinyPdf(sentence, { breakXref = false } = {}) {
  const content = `BT /F1 12 Tf 20 100 Td (${sentence}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${breakXref ? 9999 : xref}\n%%EOF\n`;
  // Buffer.from on a short string uses Node's shared pool (non-zero byteOffset), like small uploads.
  return Buffer.from(pdf, "latin1");
}

test("small PDFs parse every time, including ones with a damaged xref offset", async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const text = await extractFileText(tinyPdf("Refunds are allowed within 30 days of purchase."), "policy.pdf", "application/pdf");
    assert.match(text, /Refunds are allowed within 30 days/);
  }
  const repaired = await extractFileText(tinyPdf("Damaged but readable.", { breakXref: true }), "broken.pdf", "application/pdf");
  assert.match(repaired, /Damaged but readable/);
  await assert.rejects(extractFileText(Buffer.from("%PDF-1.4\nnot really a pdf"), "bad.pdf", "application/pdf"), /Could not read this PDF/);
});

test("structured output is normalised from objects, JSON text and content parts", () => {
  const expected = { refundDays: 30, eligible: true };
  assert.deepEqual(normalizeStructuredOutput(expected), expected);
  assert.deepEqual(normalizeStructuredOutput('```json\n{"refundDays":30,"eligible":true}\n```'), expected);
  assert.deepEqual(normalizeStructuredOutput([{ type: "text", text: '{"refundDays":30,"eligible":true}', index: 0 }]), expected);
  assert.deepEqual(normalizeStructuredOutput(new AIMessage({ content: [{ type: "text", text: '{"refundDays":30,"eligible":true}' }] })), expected);
  assert.throws(() => normalizeStructuredOutput("not json"), /not valid JSON/);
  assert.throws(() => normalizeStructuredOutput([1, 2]), /not valid JSON|JSON object/);
});

test("LLM fields resolve even when the model returns content parts, and OpenAI uses tool calling", async (t) => {
  t.mock.method(ChatOpenAI.prototype, "withStructuredOutput", (_schema, options) => {
    assert.equal(options.method, "functionCalling");
    return { invoke: async () => [{ type: "text", text: '{"refundDays":30,"eligible":true,"decision":"approve"}', index: 0 }] };
  });
  const node = (id, nodeType, config = {}) => ({ id, type: "agentFlowNode", position: { x: 0, y: 0 }, data: { nodeType, label: id, config } });
  const flowData = {
    nodes: [
      node("start", "start"),
      node("llm", "llm", { model: "gpt-6-luna", credentialId: "cred", structuredOutput: [{ key: "refundDays", type: "number" }, { key: "eligible", type: "boolean" }, { key: "decision", type: "enum", enumValues: "approve,deny" }] }),
      node("reply", "directReply", { message: "days={{ llm.output.refundDays }} eligible={{ llm.output.eligible }} decision={{ llm.output.decision }}" }),
    ],
    edges: [{ source: "start", target: "llm" }, { source: "llm", target: "reply" }],
  };
  const result = await runAgentflow({ flowId: "f", chatId: "c", sessionId: "s", history: [], flowData, question: "Order A123", credentials: { cred: { provider: "openai", apiKey: "x" } } });
  assert.equal(result.text, "days=30 eligible=true decision=approve");
});

test("runtime variables only read allowlisted, non-secret environment names", (t) => {
  const previous = process.env.RUNTIME_VARIABLES_ALLOWED;
  t.after(() => { if (previous === undefined) delete process.env.RUNTIME_VARIABLES_ALLOWED; else process.env.RUNTIME_VARIABLES_ALLOWED = previous; });
  process.env.RUNTIME_VARIABLES_ALLOWED = "SUPPORT_EMAIL, CREDENTIALS_ENCRYPTION_KEY, NODE_ENV";
  assert.equal(runtimeVariableAllowed("SUPPORT_EMAIL"), true);
  assert.equal(runtimeVariableAllowed("OTHER_VALUE"), false);
  // Server secrets and runtime settings stay blocked even when listed.
  assert.equal(runtimeVariableAllowed("CREDENTIALS_ENCRYPTION_KEY"), false);
  assert.equal(runtimeVariableAllowed("NODE_ENV"), false);
  assert.equal(runtimeVariableAllowed("OPENAI_API_KEY"), false);
  delete process.env.RUNTIME_VARIABLES_ALLOWED;
  assert.equal(runtimeVariableAllowed("SUPPORT_EMAIL"), false);
});
