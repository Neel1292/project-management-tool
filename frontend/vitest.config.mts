import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Frontend test setup.
 *
 * ## Why vitest
 *
 * It runs the same TypeScript the app already uses, needs no Babel config, and
 * reads `tsconfig.json` paths — so `@/components/ui/Button` resolves in a test
 * exactly as it does in a page. That matters more than any single feature: a
 * test that has to import things differently from the app is a test that drifts.
 *
 * ## Why one environment, opted out per file
 *
 * `jsdom` is the default because nearly every test renders something. Pure-logic
 * tests under `src/lib/**` run faster without a DOM, so those files start with:
 *
 * ```ts
 * // @vitest-environment node
 * ```
 *
 * An opt-out per file scales better than a list of opt-ins per directory: a new
 * test file works the moment it is written, and the exception is visible at the
 * top of the file that needs it.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    globals: false,
    css: false,
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    setupFiles: ["./vitest.setup.ts"],
  },
});