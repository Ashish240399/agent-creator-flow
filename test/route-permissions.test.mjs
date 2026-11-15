import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// A guard against new routes forgetting the role check: every handler that changes something in a workspace
// must call requirePermission (or authorize through a helper that checks the role).
const root = new URL("../src/app/api/", import.meta.url).pathname;
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name === "route.ts") files.push(path);
  }
})(root);

/** Handlers that are allowed without requirePermission, with the reason. */
const exempt = new Map([
  ["auth/login/route.ts POST", "signing in"],
  ["auth/logout/route.ts POST", "signing out"],
  ["auth/register/route.ts POST", "creating an account"],
  ["auth/sso/start/route.ts POST", "starting a sign-in"],
  ["auth/password/route.ts POST", "changing your own password"],
  ["auth/sessions/route.ts DELETE", "signing yourself out everywhere"],
  ["invites/[token]/route.ts POST", "accepting an invite: checked against the invited email, not a role"],
]);

function handlers(source) {
  const result = [];
  const pattern = /export async function (GET|POST|PUT|PATCH|DELETE)\(/g;
  let match;
  const starts = [];
  while ((match = pattern.exec(source))) starts.push({ method: match[1], index: match.index });
  starts.forEach((start, i) => result.push({ method: start.method, body: source.slice(start.index, starts[i + 1]?.index ?? source.length) }));
  return result;
}

test("every internal route that changes data checks the caller's role", () => {
  const missing = [];
  for (const file of files) {
    const rel = relative(root, file);
    const source = readFileSync(file, "utf8");
    for (const { method, body } of handlers(source)) {
      if (method === "GET") continue;
      const key = `${rel} ${method}`;
      if (exempt.has(key) || exempt.has(`${rel.split("/")[0]}/* ${method}`)) continue;
      const usesSession = body.includes("getSession()") || body.includes("requireSession(");
      if (!usesSession) continue; // Public v1 routes authorize with authorizeFlowRequest / authorizeFlowOwnerRequest.
      if (!/requirePermission\(|requireSession\("/.test(body)) missing.push(key);
    }
  }
  assert.deepEqual(missing, []);
});

test("routes that authorize flow owners pass the permission they need", () => {
  const source = readFileSync(join(root, "v1/chatmessage/[flowId]/route.ts"), "utf8");
  assert.match(source, /authorizeFlowOwnerRequest\(request, flowId, "flows:write"\)/);
});
