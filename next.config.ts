import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // QuickJS (the Custom Function and JavaScript tool sandbox) loads a .wasm file next to its own module, so it
  // must stay in node_modules instead of being bundled, and the file must ship with the serverless functions.
  serverExternalPackages: ["quickjs-emscripten", "quickjs-emscripten-core", "@jitl/quickjs-wasmfile-release-sync"],
  outputFileTracingIncludes: {
    "/api/**/*": ["./node_modules/@jitl/quickjs-wasmfile-release-sync/dist/*.wasm"],
  },
};

export default nextConfig;
