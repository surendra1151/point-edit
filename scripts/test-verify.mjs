import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";

const cwd = await fs.mkdtemp(path.resolve("apps/pe-e2e-verify-"));
let css = "";
const server = http.createServer((_, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end(`<!DOCTYPE html><style>body{margin:0} ${css}</style><h1>Test page</h1>`);
});
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  async function run(expected, ...flags) {
    const result = await promisify(execFile)(process.execPath, [path.resolve("packages/cli/cli.mjs"), "verify", url, ...flags], { cwd, env: { ...process.env, POINT_EDIT_READY: "h1" } })
      .catch(e => e);
    assert.equal(result.code ?? 0, expected, result.stderr || result.stdout);
    return JSON.parse(result.stdout).report;
  }
  assert.ok((await run(1)).every(row => row.issues[0].includes("Missing baseline")));
  await run(0, "--update");
  await run(0);
  css = "h1{color:red}";
  assert.ok((await run(1)).every(row => row.issues.some(i => i.includes("pixels changed"))));
  css = "@media(max-width: 500px){h1{background:red;width:800px}}";
  const rows = await run(1);
  assert.match(rows[0].issues.join(" "), /overflows.*dimensions changed/);
  assert.deepEqual(rows.slice(1).map(row => row.issues), [[], []]);
  await run(1, "--update");
  css = "";
  await run(0);
  console.log("Verified baseline creation, comparison, mobile regression and protected update.");
} finally {
  server.close();
  await fs.rm(cwd, { recursive: true, force: true });
}
