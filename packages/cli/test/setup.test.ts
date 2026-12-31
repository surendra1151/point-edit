import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeEach, afterEach, expect, test } from "vitest";
import { apply, isOn, plan, version } from "../setup.mjs";

let root: string;
const at = (file: string) => path.join(root, file);
const read = (file: string) => fs.readFileSync(at(file), "utf8");
const write = (file: string, value: string) => fs.writeFileSync(at(file), value);
const cli = (...args: string[]) =>
  execFileSync(process.execPath, [path.resolve(import.meta.dirname, "../cli.mjs"), ...args], {
    cwd: root,
    encoding: "utf8",
  });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-setup-"));
  fs.mkdirSync(at("src"));
  write(
    "package.json",
    JSON.stringify({ dependencies: { react: "^18", "react-dom": "^18" }, devDependencies: { vite: "^6" } }),
  );
  write("src/main.tsx", 'import { createRoot } from "react-dom/client";\ncreateRoot(document.body).render(<App />);');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test("previews without edits, handles absent config and repeated init", () => {
  expect(cli("init", "--dry-run")).toContain("No files changed");
  expect(fs.existsSync(at("vite.config.mjs"))).toBe(false);
  expect(read("src/main.tsx")).not.toContain("PointEdit");
  cli("init", "--yes", "--no-install");
  expect(JSON.parse(read("package.json")).dependencies["@point-edit/react"]).toBe(version);
  expect(read("vite.config.mjs")).toContain("pointEdit({ enabled: true })");
  expect(read("src/main.tsx")).toContain("<PointEdit />");
  expect(plan(root).changes).toHaveLength(0);
});
test("handles StrictMode, an assigned ReactDOM root and a callback config without rewriting existing imports", () => {
  write("yarn.lock", "");
  write(
    "vite.config.ts",
    'import {defineConfig} from "vite";\nexport default defineConfig(({mode})=>({plugins:[react()],base:"/app/"}));',
  );
  write(
    "src/main.tsx",
    'import ReactDOM from "react-dom/client";\nconst root = ReactDOM.createRoot(document.body); root.render(<StrictMode><App /></StrictMode>);',
  );
  const setup = plan(root);
  expect(setup.manager).toBe("yarn");
  apply(setup);
  expect(read("vite.config.ts")).toContain('pointEdit({ enabled: true }), react()],base:"/app/"');
  expect(read("src/main.tsx")).toContain("<StrictMode><App /></StrictMode>");
  expect(plan(root).changes).toHaveLength(0);
});
test("declines ambiguous projects and stale plans", () => {
  const setup = plan(root);
  write("src/main.tsx", "// newer");
  expect(() => apply(setup)).toThrow(/changed/);
  expect(fs.existsSync(at("vite.config.mjs"))).toBe(false);
  expect(() => plan(root)).toThrow(/createRoot/);
  write("src/main.jsx", "");
  expect(() => plan(root)).toThrow(/one main/);
});
test("restores files and lockfile on failed installation", () => {
  write("package-lock.json", "original");
  const before = read("package.json");
  expect(() =>
    apply(plan(root), () => {
      write("package-lock.json", "partial");
      throw new Error("failed");
    }),
  ).toThrow("failed");
  expect(read("package.json")).toBe(before);
  expect(read("package-lock.json")).toBe("original");
  expect(read("src/main.tsx")).not.toContain("PointEdit");
  expect(fs.existsSync(at("vite.config.mjs"))).toBe(false);
});
test("writes in each file's own style, so its lint rules still pass", () => {
  write("vite.config.ts", "import react from '@vitejs/plugin-react'\n\nexport default {\n\tplugins: [react()],\n}\n");
  write(
    "src/main.tsx",
    "import { createRoot } from 'react-dom/client'\n\nfunction start() {\n\tcreateRoot(document.body).render(\n\t\t<App />,\n\t)\n}\nstart()\n",
  );
  apply(plan(root));
  expect(read("vite.config.ts")).toMatch(/^import pointEdit from '@point-edit\/vite-plugin'\n/);
  expect(read("src/main.tsx")).toMatch(/^import \{ PointEdit \} from '@point-edit\/react'\n/);
  expect(read("src/main.tsx")).toContain("\t\t<>\n\t\t\t<App />\n\t\t\t<PointEdit />\n\t\t</>,\n");
  expect(plan(root).changes).toHaveLength(0);
});

test("tells whether the config switches it on", () => {
  const config = (options: string) => {
    write("vite.config.ts", `import pointEdit from "@point-edit/vite-plugin";\nexport default { plugins: [pointEdit(${options})] };`);
    return isOn(root);
  };
  for (const on of ["{ enabled: true }", '{ enabled: mode === "dev" }', "options", "{ ...shared }"]) expect(config(on), on).toBe(true);
  for (const off of ["", "{}", "{ enabled: false }", "{ network: true }"]) expect(config(off), off).toBe(false);
});
