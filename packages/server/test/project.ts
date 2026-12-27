import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import type { ComposeEnd, ElementKind, PlacePosition } from "@point-edit/core";
import { createApplyService } from "../src/apply.js";
import { createComposeService } from "../src/compose/service.js";

/** A small real project: edits go the way they do from the page, planned, checked and written to a file. */

const REPO = path.resolve(import.meta.dirname, "../../..");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

export function project(files: Record<string, string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-drops-")));
  roots.push(root);
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(root, "node_modules"));
  const all = {
    "package.json": JSON.stringify({ name: "x", dependencies: { react: "19", tailwindcss: "4" } }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", strict: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", target: "es2022" },
      include: ["src"],
    }),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const apply = createApplyService(root);
  const compose = createComposeService(root, {} as never, apply);
  const read = (file = "src/A.tsx") => fs.readFileSync(path.join(root, file), "utf8");
  const at = (find: string, more: Partial<Extract<ComposeEnd, { file: string }>> = {}, file = "src/A.tsx"): ComposeEnd => {
    const lines = read(file).slice(0, read(file).indexOf(find)).split(/\r?\n/);
    return { file, line: lines.length, column: lines.at(-1)!.length + 1, ...more };
  };
  const drop = (kind: ElementKind, target: ComposeEnd, position: PlacePosition = "after") =>
    compose.handle({ action: "element", element: { kind }, target, position });
  const write = (r: Awaited<ReturnType<typeof drop>>) => {
    if (!r.ok || r.action !== "plan") throw new Error(r.ok ? r.action : r.error);
    const done = apply.write(r.planId);
    if ("error" in done) throw new Error(done.error);
    return done.applyId;
  };
  return { root, apply, compose, read, at, drop, write };
}
export const page = (body: string, head = "") =>
  `${head}export default function A({ open = true, items = ["a"] }: { open?: boolean; items?: string[] }) {\n  return (\n    <main>\n      ${body}\n    </main>\n  );\n}\n`;
