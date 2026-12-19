// Fails when the lazy overlay chunk, or the code editor that loads on Edit, grows past its budget. Measured minified
// and gzipped, which is what an app's bundler ships: Vite's library build
// leaves ES output unminified, so the size it prints overstates the cost.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { transformSync } from "esbuild";

const BUDGETS = [
  { name: "Overlay chunk", file: /^PointEditOverlay-.*\.js$/, kb: 40 },
  { name: "Code editor (loads on Edit)", file: /^CodeEditor-.*\.js$/, kb: 200 },
];
const dist = path.resolve(import.meta.dirname, "../packages/react/dist");
for (const { name, file, kb: budget } of BUDGETS) {
  const chunk = fs.readdirSync(dist).find((f) => file.test(f));
  if (!chunk) {
    console.error(`${name}: not found. Run \`npm run build\` first.`);
    process.exit(1);
  }
  const code = fs.readFileSync(path.join(dist, chunk), "utf8");
  const min = transformSync(code, { minify: true, format: "esm" }).code;
  const kb = zlib.gzipSync(min).length / 1024;
  console.log(`${name}: ${kb.toFixed(1)} KB min+gzip (budget ${budget} KB)`);
  if (kb > budget) process.exitCode = 1;
}

// React stays the app's own: a copy bundled here is this repo's version, and breaks in an app on another one.
for (const file of fs.readdirSync(dist).filter((f) => f.endsWith(".js"))) {
  if (!/__SECRET_INTERNALS|__CLIENT_INTERNALS/.test(fs.readFileSync(path.join(dist, file), "utf8"))) continue;
  console.error(`${file} has React bundled in. Add the entry point it imports to \`external\` in packages/react/vite.config.ts.`);
  process.exitCode = 1;
}
