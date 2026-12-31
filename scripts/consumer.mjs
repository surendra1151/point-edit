// Run after the library build. Outside the repo, workspace hoisting and
// the demo's aliases can't conceal missing dependencies or package files.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { assertExcluded } from "./check-production.mjs";

// TypeScript 7 has another API and comes with new Vite 8 apps, so both are tried.
const [react = "18", vite = "6", typescript = Number(vite) >= 8 ? "7" : "5"] = process.argv.slice(2);
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-consumer-")));
const write = (name, content) => fs.writeFileSync(path.join(dir, name), content);
const run = (command, args) => execFileSync(command, args, { cwd: dir, stdio: "inherit" });
try {
  const workspaces = ["core", "server", "vite-plugin", "react"].map((name) => "--workspace=@point-edit/" + name);
  workspaces.push("--workspace=point-edit");
  execFileSync("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", dir, ...workspaces], {
    stdio: "inherit",
  });
  write("package.json", JSON.stringify({ private: true, type: "module" }));
  const packs = fs.readdirSync(dir).filter((name) => name.endsWith(".tgz"));
  if (packs.length !== 5) throw new Error("Expected five tarballs");
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--fetch-retries=1",
    packs.find((name) => /^point-edit-\d/.test(name)),
    "react@" + react,
    "react-dom@" + react,
    "vite@" + vite,
    "@types/react@" + react,
    "@types/react-dom@" + react,
    "typescript@" + typescript,
  ]);
  write("index.html", '<div id="root"></div><script type="module" src="/main.tsx"></script>');
  write(
    "main.tsx",
    `import React from "react";
import {createRoot} from "react-dom/client";
createRoot(document.getElementById("root")!).render(<button>Consumer</button>);`,
  );
  // Laid out like Vite's own template: the settings are in a config that tsconfig.json only refers to.
  write("tsconfig.json", JSON.stringify({ files: [], references: [{ path: "./tsconfig.app.json" }] }));
  const compilerOptions = { strict: true, jsx: "react-jsx", target: "ES2022", module: "ESNext", moduleResolution: "bundler", noEmit: true, types: [] };
  write("tsconfig.app.json", JSON.stringify({ compilerOptions, include: ["*.tsx"] }));
  write("vite.config.mjs", "export default ({mode}) => ({plugins: []});");
  const cli = path.join(dir, "node_modules/point-edit/cli.mjs");
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  run(process.execPath, [cli, "init", "--local", ".", "--yes"]);
  run(process.execPath, [cli, "init", "--yes"]);
  run(process.execPath, [cli, "doctor"]);
  write(
    "vite.config.mjs",
    read("vite.config.mjs").replace(
      "pointEdit({ enabled: true })",
      'pointEdit({enabled: true, production: mode === "review", tagInProduction: mode === "review"})',
    ),
  );
  run(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.app.json"]);
  const { build, createServer } = await import(pathToFileURL(path.join(dir, "node_modules/vite/dist/node/index.js")));
  const options = { root: dir, logLevel: "error" };
  await build(options);
  const dist = path.join(dir, "dist");
  assertExcluded(dist);
  await build({ ...options, mode: "review" });
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  if (!html.includes("__POINT_EDIT__") || html.includes(dir) || html.includes("applyEndpoint"))
    throw new Error("Unexpected private review build configuration");
  const assets = path.join(dist, "assets");
  const tagged = fs
    .readdirSync(assets)
    .some((file) => file.endsWith(".js") && fs.readFileSync(path.join(assets, file), "utf8").includes("main.tsx:"));
  if (!tagged) throw new Error("Private review build did not tag the component");
  const server = await createServer({ ...options, server: { host: "127.0.0.1", port: 0 } });
  try {
    await server.listen();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.on("pageerror", (error) => console.error(error));
      await page.goto(server.resolvedUrls.local[0]);
      await page.locator("button[data-pe-id]").filter({ hasText: "Consumer" }).waitFor();
      await page.getByRole("button", { name: "Open Dev Mode" }).click();
      await page.getByRole("combobox", { name: "Command bar" }).waitFor();
      // Saving runs the type check with this app's own TypeScript.
      const edit = (body) =>
        page.evaluate(
          async (body) => (await fetch("/__point-edit/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(),
          body,
        );
      write("Card.tsx", "export function Card({ title }: { title: string }) {\n  return (\n    <div>\n      <p>{title}</p>\n    </div>\n  );\n}\n");
      const opened = await edit({ action: "open", file: "Card.tsx" });
      const save = (code) => edit({ action: "save", file: "Card.tsx", revision: opened.revision, code });
      const wrong = await save(opened.code.replace("<p>{title}</p>", "<p id={5}>{title}</p>"));
      if (wrong.ok || !wrong.checks?.some((c) => c.id === "types" && c.status === "fail"))
        throw new Error("A type error was not caught: " + JSON.stringify(wrong));
      const saved = await save(opened.code.replace("<p>{title}</p>", "<p>{title}</p>\n      <p>Added</p>"));
      const types = saved.checks?.find((c) => c.id === "types");
      if (!saved.ok || types?.status !== "pass" || types.note !== "tsconfig.app.json" || !read("Card.tsx").includes("Added"))
        throw new Error("An added element was not saved: " + JSON.stringify(saved));
      console.log("Consumer passed for React", react, "Vite", vite, "TypeScript", typescript);
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
