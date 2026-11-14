import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: [".next/**", "node_modules/**", "packages/*/dist/**", "next-env.d.ts", ".claude/**", "replica/**"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    // The embeddable widget is a dependency-free script written in older JavaScript on purpose
    // (var, `var self = this` inside custom-element methods), so the TypeScript style rules do not apply.
    files: ["public/**/*.js"],
    rules: {
      "@typescript-eslint/no-this-alias": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { caughtErrors: "none" }],
    },
  },
];

export default config;
