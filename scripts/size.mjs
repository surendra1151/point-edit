// Fails when the lazy overlay chunk grows past its budget. Measured minified
// and gzipped, which is what an app's bundler ships: Vite's library build
// leaves ES output unminified, so the size it prints overstates the cost.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { transformSync } from "esbuild";

const BUDGET_KB = 40;
const dist = path.resolve(import.meta.dirname, "../packages/react/dist");
const chunk = fs.readdirSync(dist).find((f) => /^PointEditOverlay-.*\.js$/.test(f));
if (!chunk) {
  console.error("No overlay chunk found. Run `npm run build` first.");
  process.exit(1);
}
const code = fs.readFileSync(path.join(dist, chunk), "utf8");
const min = transformSync(code, { minify: true, format: "esm" }).code;
const kb = zlib.gzipSync(min).length / 1024;
console.log(`Overlay chunk: ${kb.toFixed(1)} KB min+gzip (budget ${BUDGET_KB} KB)`);
if (kb > BUDGET_KB) process.exit(1);
