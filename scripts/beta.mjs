// Read-only npm checks. Actual publication is a separate maintainer action.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const registry = "--registry=https://registry.npmjs.org/";
const npm = (...args) => JSON.parse(execFileSync("npm", [...args, registry, "--json"], { encoding: "utf8" }));
const mode = process.argv[2];
assert.ok(["dry-run", "registry"].includes(mode), "Choose dry-run or registry");
const names = ["core", "server", "vite-plugin", "react", "cli"];
const manifest = (dir) => JSON.parse(fs.readFileSync(`packages/${dir}/package.json`, "utf8"));
const { version } = manifest("cli");
assert.match(version, /^\d+\.\d+\.\d+-beta\.\d+$/);
const artifacts = [];
for (const dir of names) {
  const pkg = manifest(dir);
  const cli = dir === "cli";
  const name = cli ? "point-edit" : "@point-edit/" + dir;
  assert.equal(pkg.name, name);
  assert.equal(pkg.version, version, name);
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.publishConfig.access, "public");
  assert.ok(!pkg.private);
  for (const [dep, range] of Object.entries(pkg.dependencies)) {
    if (dep.startsWith("@point-edit/")) assert.equal(range, version, dep);
  }
  if (mode === "registry") {
    const tags = npm("view", name, "dist-tags");
    assert.equal(tags.beta, version, name);
    if (tags.latest === version) {
      // npm also set latest when it replaced the initial staging placeholder.
      // Refuse to mask an existing stable version on subsequent beta releases.
      const versions = [npm("view", name, "versions")].flat();
      assert.ok(versions.includes(version), name + " missing beta version");
      assert.ok(!versions.some((v) => /^\d+\.\d+\.\d+$/.test(v)), name + " beta displaced stable latest");
      console.warn(name, "has no stable version yet. Unversioned installs also receive the beta.");
    }
    console.log(name, "beta", version);
    continue;
  }
  const filename = name.replace("@", "").replace("/", "-") + "-" + version + ".tgz";
  const archive = path.resolve("dist/beta", filename);
  const info = npm("publish", archive, "--dry-run", "--ignore-scripts", "--offline", "--access", "public", "--tag", "beta");
  assert.equal(info.id, name + "@" + version);
  const files = new Set(info.files.map((f) => f.path));
  const required = ["LICENSE", "package.json", "README.md"];
  if (cli) {
    required.push("cli.mjs", "setup.mjs", "verify.mjs");
    assert.ok(info.files.find((f) => f.path === "cli.mjs")?.mode & 0o111, "CLI needs executable mode");
  } else {
    required.push("dist/index.js", "dist/index.d.ts");
    if (dir === "react") required.push("THIRD-PARTY-NOTICES.md");
    if (dir === "vite-plugin") required.push("index.cjs");
  }
  for (const file of required) assert.ok(files.has(file), name + " missing " + file);
  for (const file of files) {
    assert.ok(required.includes(file) || (!cli && /^dist\/[\w./-]+\.(js|d\.ts|map)$/.test(file)), "Unexpected " + file);
  }
  artifacts.push({ name, version, filename, size: info.size, integrity: info.integrity });
  console.log(info.id, files.size, "files,", info.size, "bytes");
}
if (mode === "dry-run") {
  fs.writeFileSync("dist/beta/manifest.json", JSON.stringify(artifacts, null, 2) + "\n");
}
