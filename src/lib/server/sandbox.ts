import "server-only";

// Runs user code in QuickJS compiled to WebAssembly. The VM has no Node, file, network or host access:
// only the JSON values passed in as globals and a console that collects lines. Each run gets a fresh
// runtime with a memory limit and a deadline, so an infinite loop or a large allocation fails cleanly.

import { getQuickJS, shouldInterruptAfterDeadline, type QuickJSContext, type QuickJSHandle } from "quickjs-emscripten";
import { AppError } from "@/lib/server/errors";

export type SandboxOptions = {
  /** Wall-clock limit for the run, including awaited promises inside the VM. */
  timeoutMs?: number;
  memoryBytes?: number;
};

export type SandboxResult = { output: string; logs: string[] };

const DEFAULT_TIMEOUT_MS = 2_000;
const MAX_TIMEOUT_MS = 10_000;
const DEFAULT_MEMORY_BYTES = 32 * 1024 * 1024;
const MAX_STACK_BYTES = 512 * 1024;
const MAX_CODE_LENGTH = 50_000;
const MAX_OUTPUT_LENGTH = 100_000;
const MAX_LOG_LINES = 100;

let quickJs: ReturnType<typeof getQuickJS> | undefined;

function loadQuickJs() {
  quickJs ??= getQuickJS().catch((error) => {
    quickJs = undefined;
    throw error;
  });
  return quickJs;
}

function setGlobalJson(vm: QuickJSContext, name: string, value: unknown) {
  const text = vm.newString(JSON.stringify(value ?? null));
  const parsed = vm.evalCode(`(text) => JSON.parse(text)`);
  if (parsed.error) {
    parsed.error.dispose();
    text.dispose();
    throw new AppError("Sandbox setup failed", 500);
  }
  const result = vm.callFunction(parsed.value, vm.undefined, text);
  parsed.value.dispose();
  text.dispose();
  if (result.error) {
    result.error.dispose();
    throw new AppError("Sandbox setup failed", 500);
  }
  vm.setProp(vm.global, name, result.value);
  result.value.dispose();
}

function errorText(vm: QuickJSContext, handle: QuickJSHandle): string {
  const dumped: unknown = vm.dump(handle);
  if (typeof dumped === "object" && dumped !== null) {
    const record = dumped as { name?: unknown; message?: unknown };
    if (record.message === "interrupted") return "The code took too long and was stopped";
    if (typeof record.message === "string") return `${typeof record.name === "string" ? `${record.name}: ` : ""}${record.message}`.slice(0, 500);
  }
  if (typeof dumped === "string" && /out of memory/i.test(dumped)) return "The code used too much memory";
  return String(dumped).slice(0, 500);
}

/**
 * Runs `code` as the body of an async function. Each key of `globals` becomes a global variable holding a
 * copy of that JSON value. A returned string is used as is; anything else is JSON encoded.
 */
export async function runSandboxedCode(code: string, globals: Record<string, unknown>, options: SandboxOptions = {}): Promise<SandboxResult> {
  if (!code.trim()) throw new AppError("Write some code to run", 400);
  if (code.length > MAX_CODE_LENGTH) throw new AppError(`Code must be at most ${MAX_CODE_LENGTH} characters`, 400);
  for (const name of Object.keys(globals)) {
    if (!/^\$?[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new AppError(`Invalid sandbox variable name: ${name}`, 400);
  }

  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(50, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const quickJs = await loadQuickJs();
  const runtime = quickJs.newRuntime();
  runtime.setMemoryLimit(options.memoryBytes ?? DEFAULT_MEMORY_BYTES);
  runtime.setMaxStackSize(MAX_STACK_BYTES);
  const deadline = Date.now() + timeoutMs;
  const pastDeadline = shouldInterruptAfterDeadline(deadline);
  let interrupted = false;
  runtime.setInterruptHandler((rt) => {
    if (!pastDeadline(rt)) return false;
    interrupted = true;
    return true;
  });
  const vm = runtime.newContext();
  const logs: string[] = [];

  try {
    const log = vm.newFunction("log", (...args) => {
      if (logs.length >= MAX_LOG_LINES) return;
      logs.push(args.map((arg) => {
        const value: unknown = vm.dump(arg);
        return typeof value === "string" ? value : JSON.stringify(value);
      }).join(" ").slice(0, 2000));
    });
    const consoleObject = vm.newObject();
    for (const method of ["log", "info", "warn", "error"]) vm.setProp(consoleObject, method, log);
    vm.setProp(vm.global, "console", consoleObject);
    consoleObject.dispose();
    log.dispose();

    for (const [name, value] of Object.entries(globals)) setGlobalJson(vm, name, value);

    // The user code runs inside an async function so it may use await on promises it creates itself.
    const wrapped = `(async () => {\n  const __value = await (async function () {\n${code}\n  })();\n  if (typeof __value === "string") return __value;\n  if (__value === undefined) return "";\n  return JSON.stringify(__value);\n})()`;
    const evaluated = vm.evalCode(wrapped, "custom-code.js");
    if (evaluated.error) {
      if (interrupted) { evaluated.error.dispose(); throw new AppError("The code took too long and was stopped", 400); }
      const message = errorText(vm, evaluated.error);
      evaluated.error.dispose();
      throw new AppError(`Code error: ${message}`, 400);
    }
    const promise = evaluated.value;
    try {
      // Settle promises created inside the VM. The interrupt handler stops runaway jobs at the deadline.
      while (Date.now() < deadline) {
        const state = vm.getPromiseState(promise);
        if (state.type !== "pending") {
          // Only the state is needed here; the value is read again below.
          if (state.type === "fulfilled") state.value.dispose();
          else state.error.dispose();
          break;
        }
        const jobs = runtime.executePendingJobs();
        if (jobs.error) {
          const message = errorText(vm, jobs.error);
          jobs.error.dispose();
          throw new AppError(`Code error: ${message}`, 400);
        }
        if (jobs.value === 0) break;
      }
      const state = vm.getPromiseState(promise);
      if (interrupted) {
        if (state.type === "rejected") state.error.dispose();
        if (state.type === "fulfilled") state.value.dispose();
        throw new AppError("The code took too long and was stopped", 400);
      }
      if (state.type === "pending") // No host API is async, so a pending promise means it never resolves, or the VM ran out of memory
      // (QuickJS cannot catch that inside an async function).
      throw new AppError("The code did not finish: it ran out of memory, or awaited a promise that never resolves", 400);
      if (state.type === "rejected") {
        const message = errorText(vm, state.error);
        state.error.dispose();
        throw new AppError(`Code error: ${message}`, 400);
      }
      const value: unknown = vm.dump(state.value);
      state.value.dispose();
      const output = typeof value === "string" ? value : "";
      if (output.length > MAX_OUTPUT_LENGTH) throw new AppError(`Code output must be at most ${MAX_OUTPUT_LENGTH} characters`, 400);
      return { output, logs };
    } finally {
      promise.dispose();
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/interrupted/i.test(message)) throw new AppError("The code took too long and was stopped", 400);
    if (/memory/i.test(message)) throw new AppError("The code used too much memory", 400);
    throw new AppError("The code could not run in the sandbox", 400);
  } finally {
    try { vm.dispose(); } catch { /* A failed run can leave handles that block disposal. */ }
    try { runtime.dispose(); } catch { /* Same as above. */ }
  }
}
