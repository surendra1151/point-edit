// Sets one version for the published packages, and for the exact versions they ask of each other:
//   node scripts/version.mjs 0.2.0
import fs from "node:fs";
import path from "node:path";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version ?? "")) {
  console.error("Give a version, such as 0.2.0.");
  process.exit(1);
}
for (const dir of ["packages/core", "packages/server", "packages/vite-plugin", "packages/react", "packages/cli", "apps/playground", "examples/react-vite", "examples/react-tailwind", "examples/design-system"]) {
  const file = path.resolve(import.meta.dirname, "..", dir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!pkg.private) pkg.version = version;
  for (const deps of [pkg.dependencies, pkg.devDependencies]) {
    for (const dep of Object.keys(deps ?? {})) if (dep.startsWith("@point-edit/")) deps[dep] = version;
  }
  fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`${pkg.name} ${pkg.version}`);
}
