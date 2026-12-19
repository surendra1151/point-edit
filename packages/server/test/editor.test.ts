import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditRequest, EditResponse } from "@point-edit/core";
import { createApplyService, createComposeService, createEditor } from "../src/index";

let root: string;
const at = (file: string) => path.join(root, file);
const CARD = [
  'import { useState } from "react";',
  "",
  "export default function Card() {",
  "  const [n, setN] = useState(0);",
  "  return (",
  "    <section>",
  '      <button type="button" onClick={() => setN(n + 1)}>',
  "        Añadir {n}",
  "      </button>",
  "    </section>",
  "  );",
  "}",
  "",
].join("\n");

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-editor-")));
  fs.mkdirSync(at("src/components"), { recursive: true });
  fs.writeFileSync(at("package.json"), JSON.stringify({ dependencies: { react: "18", tailwindcss: "4" } }));
  fs.writeFileSync(at("src/components/Card.tsx"), CARD);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const FILE = "src/components/Card.tsx";
function setUp(compile?: (file: string) => Promise<void>) {
  const apply = createApplyService(root);
  const compose = createComposeService(root, { apiKey: "" }, apply);
  const { handle } = createEditor({ root, apply, compose, compile });
  const ask = async <A extends EditRequest["action"]>(request: Extract<EditRequest, { action: A }>) =>
    (await handle(request)) as EditResponse;
  const open = async (file = FILE, line?: number, column?: number) => {
    const r = await ask({ action: "open", file, line, column });
    if (!r.ok || r.action !== "open") throw new Error(JSON.stringify(r));
    return r;
  };
  return { ask, open, compose };
}

describe("the code editor", () => {
  it("opens the whole file and says where the component and the element are", async () => {
    const opened = await setUp().open(FILE, 7, 7);
    expect(opened.code).toBe(CARD);
    expect(opened.component).toEqual({ start: 3, end: 12 });
    expect(opened.element).toEqual({ start: 7, end: 9 });
  });

  it("saves, compiles, and undoes", async () => {
    const compile = vi.fn(async () => {});
    const { ask, open } = setUp(compile);
    const { revision } = await open();
    const code = CARD.replace("Añadir", "Añadir más");
    const result = await ask({ action: "save", file: FILE, revision, code });
    expect(result).toMatchObject({ ok: true, action: "save" });
    expect(compile).toHaveBeenCalledWith(FILE);
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(code);
    if (!result.ok || result.action !== "save") return;
    expect((await open()).revision).toBe(result.revision);
    expect(await ask({ action: "undo", applyId: result.applyId! })).toMatchObject({ ok: true, revision });
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(CARD);
  });

  it("never writes a syntax error, even when forced, and says which line", async () => {
    const { ask, open } = setUp();
    const { revision } = await open();
    const code = CARD.replace("</button>", "</buton>");
    const result = await ask({ action: "save", file: FILE, revision, code, force: true });
    expect(result).toMatchObject({ ok: false, reason: "checks", canForce: false });
    if (result.ok || result.reason !== "checks") return;
    expect(result.checks[0].problems[0]).toMatch(/\(9:\d+\)/);
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(CARD);
  });

  it("holds back other problems until told to save anyway", async () => {
    const { ask, open } = setUp();
    const { revision } = await open();
    const code = CARD.replace("<section>", '<section>\n      <img src="/a.png" />');
    const result = await ask({ action: "save", file: FILE, revision, code });
    expect(result).toMatchObject({ ok: false, reason: "checks", canForce: true });
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(CARD);
    expect(await ask({ action: "save", file: FILE, revision, code, force: true })).toMatchObject({ ok: true });
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(code);
  });

  it("doesn't overwrite a change made elsewhere", async () => {
    const { ask, open } = setUp();
    const { revision } = await open();
    const theirs = CARD.replace("section>", "div>").replace("/section>", "/div>");
    fs.writeFileSync(at(FILE), theirs);
    const result = await ask({ action: "save", file: FILE, revision, code: `${CARD}// mine\n` });
    expect(result).toMatchObject({ ok: false, reason: "conflict", code: theirs });
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(theirs);
  });

  it("puts the file back when it doesn't compile", async () => {
    const { ask, open } = setUp(async () => {
      throw new Error("no such module");
    });
    const { revision } = await open();
    const result = await ask({ action: "save", file: FILE, revision, code: `${CARD}// mine\n` });
    expect(result).toMatchObject({ ok: false, reason: "error", error: expect.stringContaining("no such module") });
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(CARD);
  });

  it("keeps the file's line endings and byte order mark", async () => {
    fs.writeFileSync(at(FILE), `﻿${CARD.replace(/\n/g, "\r\n")}`);
    const { ask, open } = setUp();
    const { revision, code } = await open();
    expect(code).toBe(CARD);
    expect(await ask({ action: "save", file: FILE, revision, code: `${CARD}// mine\n` })).toMatchObject({ ok: true });
    expect(fs.readFileSync(at(FILE), "utf8")).toBe(`﻿${`${CARD}// mine\n`.replace(/\n/g, "\r\n")}`);
  });

  it("lets a large hand edit through", async () => {
    const { ask, open } = setUp();
    const { revision } = await open();
    const code = CARD + Array.from({ length: 400 }, (_, i) => `// ${i}\n`).join("");
    expect(await ask({ action: "save", file: FILE, revision, code })).toMatchObject({ ok: true });
  });

  it("refuses files outside the project", async () => {
    const { ask } = setUp();
    for (const file of ["../x.tsx", "package.json", "node_modules/a/b.tsx"])
      expect(await ask({ action: "open", file })).toMatchObject({ ok: false });
  });

  it("edits a draft as it will be in the project, and undoes it", async () => {
    const { ask, open, compose } = setUp();
    const made = await compose.handle({ action: "blank", name: "Plan" });
    if (!made.ok || made.action !== "blank") throw new Error("no draft");
    const file = made.draft.previewUrl.slice(1);
    const opened = await open(file);
    expect(opened.draft).toMatchObject({ name: "Plan", file: "src/components/Plan.tsx" });
    const code = `import Card from "./Card";\n${opened.code.replace("</section>", "<Card /></section>").replace(/(<section[^>]*)\/>/, "$1><Card /></section>")}`;
    const result = await ask({ action: "save", file, revision: opened.revision, code });
    expect(result).toMatchObject({ ok: true });
    // The preview file gets an import that works from its own folder; the editor keeps showing the real one.
    expect(fs.readFileSync(at(file), "utf8")).toContain('from "/src/components/Card"');
    expect((await open(file)).code).toBe(code);

    const renamed = await ask({
      action: "save",
      file,
      revision: (await open(file)).revision,
      code: code.replace("function Plan", "function Other"),
      force: true,
    });
    expect(renamed).toMatchObject({ ok: false, error: expect.stringContaining("export default function Plan") });

    if (!result.ok || result.action !== "save") return;
    expect(await ask({ action: "undo", applyId: result.applyId! })).toMatchObject({ ok: true });
    expect((await open(file)).code).toBe(opened.code);
  });
});
