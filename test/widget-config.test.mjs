import test from "node:test";
import assert from "node:assert/strict";
import { flowConfigSchema, readFlowConfig } from "../src/lib/agentflow/flow-config.ts";

test("widget footer and launcher settings default to a plain footer with Powered by on", () => {
  const { chatbot } = readFlowConfig({});
  assert.deepEqual({ footerText: chatbot.footerText, footerLink: chatbot.footerLink, showPoweredBy: chatbot.showPoweredBy, launcherIconUrl: chatbot.launcherIconUrl }, { footerText: "", footerLink: "", showPoweredBy: true, launcherIconUrl: "" });
});

test("footer link and launcher icon must be https; text is capped", () => {
  const ok = flowConfigSchema.parse({ chatbot: { footerText: "Acme support", footerLink: "https://acme.example/help", showPoweredBy: false, launcherIconUrl: "https://acme.example/icon.png" } });
  assert.equal(ok.chatbot.footerLink, "https://acme.example/help");
  assert.equal(ok.chatbot.showPoweredBy, false);
  for (const bad of ["javascript:alert(1)", "http://acme.example", "//acme.example", "data:image/png;base64,AAAA"]) {
    assert.equal(flowConfigSchema.safeParse({ chatbot: { footerLink: bad } }).success, false, bad);
    assert.equal(flowConfigSchema.safeParse({ chatbot: { launcherIconUrl: bad } }).success, false, bad);
  }
  assert.equal(flowConfigSchema.safeParse({ chatbot: { footerText: "x".repeat(121) } }).success, false);
});
