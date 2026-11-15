import type { NextConfig } from "next";

/** Headers for every response. The chatbot page may be framed by other sites; nothing else may. */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // QuickJS (the Custom Function and JavaScript tool sandbox) loads a .wasm file next to its own module, so it
  // must stay in node_modules instead of being bundled, and the file must ship with the serverless functions.
  serverExternalPackages: ["quickjs-emscripten", "quickjs-emscripten-core", "@jitl/quickjs-wasmfile-release-sync"],
  outputFileTracingIncludes: {
    "/api/**/*": ["./node_modules/@jitl/quickjs-wasmfile-release-sync/dist/*.wasm"],
  },
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Everything except the public chatbot page refuses to be shown inside another site's frame (clickjacking).
      { source: "/((?!chatbot/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] },
    ];
  },
};

export default nextConfig;
