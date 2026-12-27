import path from "node:path";
import { defineConfig } from "vitest/config";

const src = (pkg: string) => path.resolve(import.meta.dirname, `packages/${pkg}/src/index.ts`);

// Unit tests run against the sources, so no build is needed first.
// DOM tests opt in with a `// @vitest-environment happy-dom` comment.
export default defineConfig({
  resolve: {
    alias: {
      "@point-edit/core": src("core"),
      "@point-edit/server": src("server"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.{ts,tsx}"],
    environment: "node",
    // Many run the real TypeScript compiler or git, which is slow on a busy machine.
    testTimeout: 30_000,
  },
});
