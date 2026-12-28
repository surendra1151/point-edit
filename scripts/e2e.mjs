import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Browser tests edit real files. Keep the user's demo, drafts, .env and running
// server out of the test run, while testing the current library and Vite config.
const root = path.resolve(import.meta.dirname, "..");
const fixture = fs.mkdtempSync(path.join(root, "apps/pe-e2e-"));
try {
  const git = (...args) => execFileSync("git", args, { cwd: root });
  const files = git("ls-tree", "-rz", "--name-only", "HEAD", "--", "apps/playground/src");
  for (const file of files.toString().split("\0").filter(Boolean)) {
    const dest = path.join(fixture, path.relative("apps/playground", file));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, git("show", "HEAD:" + file));
  }
  for (const file of ["package.json", "tsconfig.json", "index.html", "vite.config.ts"]) {
    fs.copyFileSync(path.join(root, "apps/playground", file), path.join(fixture, file));
  }
  // A small component library, for kit.spec.ts.
  fs.cpSync(path.join(root, "e2e/kit/tiny-kit"), path.join(fixture, "node_modules/tiny-kit"), { recursive: true });
  // A small router, for pages.spec.ts.
  fs.cpSync(path.join(root, "e2e/kit/tiny-router"), path.join(fixture, "node_modules/tiny-router"), { recursive: true });
  // Listed as a real app lists its router, so a page may import it.
  const manifest = path.join(fixture, "package.json");
  const listed = JSON.parse(fs.readFileSync(manifest, "utf8"));
  listed.dependencies = { ...listed.dependencies, "tiny-router": "1.0.0" };
  fs.writeFileSync(manifest, JSON.stringify(listed, null, 2));
  const run = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...process.argv.slice(2)], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, PE_TEST_APP: fixture },
  });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
