#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { apply, plan, version, isOn } from "./setup.mjs";

const [command, ...flags] = process.argv.slice(2);
const usage = `Point-and-Edit ${version}

point-edit init [--local <folder>] [--dry-run] [--no-install] [--yes]
point-edit doctor
point-edit verify <local-url> [--update]

Run inside a Vite + React app. Preview with --dry-run. Use --no-install
to update files without running your package manager. Doctor is read-only.`;
async function main() {
  if (!command || ["--help", "-h"].includes(command)) return console.log(usage);
  if (command === "--version") return console.log(version);
  if (command === "verify") return (await import("./verify.mjs")).verify(flags);
  const index = flags.indexOf("--local");
  const local = index >= 0 ? flags.splice(index, 2)[1] : undefined;
  if (index >= 0 && (!local || local.startsWith("-") || command !== "init")) throw new Error(usage);
  if (
    !["init", "doctor"].includes(command) ||
    flags.some((f) => !["--dry-run", "--no-install", "--yes", "-y"].includes(f))
  )
    throw new Error(usage);
  const setup = plan(process.cwd(), local);
  const { changes, manager, missing, script } = setup;
  const start = manager + " run " + script;
  console.log("Point-and-Edit " + version + " · React + Vite · " + manager);
  for (const { file, after } of changes) {
    console.log("  Update " + file);
    for (const line of after.split("\n").filter((line) => /@point-edit\/|pointEdit\(|<PointEdit/.test(line)))
      console.log("    " + line.trim());
  }
  if (missing.length) console.log("  Install " + missing.join(", "));
  if (command === "doctor") {
    if (changes.length || missing.length) {
      process.exitCode = 1;
      return console.log("Setup incomplete. Run point-edit init.");
    }
    console.log("Configuration and package versions match.");
  } else if (changes.length || missing.length) {
    const install = (missing.length || changes.some((c) => c.file === "package.json")) && !flags.includes("--no-install");
    if (install) console.log("  Run " + manager + " install");
    if (flags.includes("--dry-run")) return console.log("Dry run. No files changed.");
    if (!flags.includes("-y") && !flags.includes("--yes")) {
      if (!process.stdin.isTTY) throw new Error("Pass --yes to apply these changes without a prompt.");
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      try {
        if (!/^y(es)?$/i.test((await prompt.question("Continue? [y/N] ")).trim())) return console.log("Cancelled.");
      } finally {
        prompt.close();
      }
    }
    apply(
      setup,
      install
        ? () => {
            const run = spawnSync(manager, ["install"], { stdio: "inherit", shell: process.platform === "win32" });
            if (run.status !== 0)
              throw new Error(manager + " install failed. Check your package manager and registry access.");
            if (plan(process.cwd()).missing.length)
              throw new Error("Could not resolve the expected packages after install.");
          }
        : undefined,
    );
    if (missing.length && !install) console.log("Next run " + manager + " install.");
  } else console.log("Already configured.");
  if (!isOn(process.cwd())) return console.log("Point-and-Edit is off. To use it, set pointEdit({ enabled: true }) in your Vite config.");
  console.log("Start or restart with " + start + ". Click the Dev Mode button in your app, or press Shift+D.");
}
main().catch((error) => {
  console.error("Point-and-Edit: " + error.message);
  console.error("Manual setup: https://github.com/surendra1151/point-edit#usage");
  process.exitCode = 1;
});
