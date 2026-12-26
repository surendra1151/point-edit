import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

it("can be required by a Vite config that loads as CommonJS", () => {
  const { exports, files } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  expect(files).toContain("index.cjs");
  const pointEdit = createRequire(import.meta.url)(path.join(root, exports["."].require));
  expect(typeof pointEdit).toBe("function");
});
