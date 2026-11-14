import test from "node:test";
import assert from "node:assert/strict";
import { runSandboxedCode } from "../src/lib/server/sandbox.ts";

test("sandbox runs code with JSON globals and returns text or JSON", async () => {
  assert.equal((await runSandboxedCode("return $input.toUpperCase();", { $input: "hello" })).output, "HELLO");
  assert.equal((await runSandboxedCode("return { total: $args.a + $args.b };", { $args: { a: 2, b: 3 } })).output, '{"total":5}');
  const awaited = await runSandboxedCode("const value = await Promise.resolve(7); console.log('seen', value); return value * 2;", {});
  assert.equal(awaited.output, "14");
  assert.deepEqual(awaited.logs, ["seen 7"]);
});

test("sandbox has no host access and enforces time and memory limits", async () => {
  for (const name of ["require", "process", "fetch", "globalThis.process"]) {
    assert.equal((await runSandboxedCode(`return typeof ${name};`, {})).output, "undefined", name);
  }
  await assert.rejects(runSandboxedCode("while (true) {}", {}, { timeoutMs: 100 }), /too long/);
  await assert.rejects(runSandboxedCode("const parts = []; while (true) parts.push('x'.repeat(1000000) + parts.length);", {}, { timeoutMs: 5000, memoryBytes: 4 * 1024 * 1024 }), /memory|too long|did not finish/);
  await assert.rejects(runSandboxedCode("throw new Error('nope');", {}), /Code error: Error: nope/);
  await assert.rejects(runSandboxedCode("return await new Promise(() => {});", {}), /did not finish/);
  // A mutated global copy does not leak into the next run.
  await runSandboxedCode("$input.x = 1; globalThis.leak = 1;", { $input: {} });
  assert.equal((await runSandboxedCode("return typeof leak;", {})).output, "undefined");
});
