import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import ts from "typescript";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") return { url: "data:text/javascript,export%20%7B%7D", shortCircuit: true };
  // Next's subpath modules have no package exports map, so plain Node needs the file name.
  if (specifier === "next/headers" || specifier === "next/server") return nextResolve(`${specifier}.js`, context);
  if (specifier.startsWith("@/")) return { url: pathToFileURL(resolvePath(projectRoot, "src", `${specifier.slice(2)}.ts`)).href, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!url.endsWith(".ts")) return nextLoad(url, context);
  const source = await readFile(fileURLToPath(url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return { format: "module", source: output, shortCircuit: true };
}
