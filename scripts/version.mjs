// Sets one version for the four packages, and for the exact versions they ask of each other:
//   node scripts/version.mjs 0.2.0
import fs from "node:fs";
import path from "node:path";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version ?? "")) {
  console.error("Give a version, such as 0.2.0.");
  process.exit(1);
}
for (const name of ["core", "server", "vite-plugin", "react"]) {
  const file = path.resolve(import.meta.dirname, "../packages", name, "package.json");
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  pkg.version = version;
  for (const dep of Object.keys(pkg.dependencies ?? {})) if (dep.startsWith("@point-edit/")) pkg.dependencies[dep] = version;
  fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`${pkg.name} ${version}`);
}
