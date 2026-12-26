import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyEdits,
  checkSyntax,
  createApplyService,
  gatherCodeContext,
  patternFor,
  runChecks,
  suggestCodeChange,
  writeCodeChange,
} from "../src/index";

const require = createRequire(import.meta.url);

const BEFORE = `export default function Welcome() {
  return <button type="button">New project</button>;
}
`;
const GOOD_EDITS = [
  {
    search: "export default function Welcome() {\n  return",
    replace:
      'import { useState } from "react";\n\nexport default function Welcome() {\n  const [open, setOpen] = useState(false);\n  return',
  },
  {
    search: '<button type="button">New project</button>;',
    replace:
      '(\n    <div>\n      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>New project</button>\n      {open && <div role="menu"><button type="button" role="menuitem">Blank</button></div>}\n    </div>\n  );',
  },
];

const reply = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
const APPROVE = { verdict: "approve", issues: [] };
const request = { request: "make it a dropdown", file: "src/Welcome.tsx", line: 2, column: 10, component: "Welcome" };
const config = { apiKey: "test-key", model: "test-model" };
const read = () => fs.readFileSync(path.join(root, "src/Welcome.tsx"), "utf8");
const sent = (mock: ReturnType<typeof vi.fn>, call: number) =>
  JSON.parse(String((mock.mock.calls[call] as [string, RequestInit])[1].body)).messages as { content: string }[];

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-code-")));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/Welcome.tsx"), BEFORE);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^18.3.1" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("suggestCodeChange", () => {
  it("checks and reviews targeted edits, then plans them; written only on confirm, and undoable", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ summary: "New project is a dropdown", edits: GOOD_EDITS }))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const apply = createApplyService(root);
    const result = await suggestCodeChange(root, request, config, apply);
    expect(result).toMatchObject({ ok: true, attempts: 1, review: { verdict: "approve" } });
    if (!result.ok) return;
    expect(result.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(result.context).toContain("Dropdown menu pattern");
    expect(result.files[0].diff).toContain("+  const [open, setOpen] = useState(false);");
    const formats = fetchMock.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).response_format.json_schema.name);
    expect(formats).toEqual(["code_change", "review"]);
    const prompt = sent(fetchMock, 0)[1].content;
    expect(prompt).toContain("Pattern to follow: Dropdown menu");
    expect(prompt).toContain("Packages you may import (nothing else): react");
    expect(read()).toBe(BEFORE);

    const written = await writeCodeChange(apply, result.planId, async () => {});
    expect(written).toMatchObject({ ok: true, action: "write" });
    expect(read()).toContain("useState(false)");
    if (written.ok && written.action === "write") apply.undo(written.applyId);
    expect(read()).toBe(BEFORE);
  });

  it("sends failed checks back to the AI, and passes once they're fixed", async () => {
    const unsafe = [
      { search: "New project</button>", replace: 'New project<span dangerouslySetInnerHTML={{ __html: "x" }} /></button>' },
    ];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ summary: "x", edits: unsafe }))
      .mockResolvedValueOnce(reply({ summary: "New project is a dropdown", edits: GOOD_EDITS }))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, request, config, createApplyService(root));
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(sent(fetchMock, 1).at(-1)?.content).toContain("dangerouslySetInnerHTML");
  });

  it("sends a reviewer's errors back too", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ summary: "x", edits: GOOD_EDITS }))
      .mockResolvedValueOnce(
        reply({ verdict: "revise", issues: [{ severity: "error", message: "The menu never closes on Escape." }] }),
      )
      .mockResolvedValueOnce(reply({ summary: "x", edits: GOOD_EDITS }))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, request, config, createApplyService(root));
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(sent(fetchMock, 2).at(-1)?.content).toContain("never closes on Escape");
  });

  it("gives up after four tries and changes nothing", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => reply({ summary: "x", edits: [{ search: "not in file", replace: "y" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, request, config, createApplyService(root));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("After 4 tries") });
    expect(read()).toBe(BEFORE);
  });

  it("refuses files outside the project and works only with a key", async () => {
    const apply = createApplyService(root);
    expect(await suggestCodeChange(root, { ...request, file: "../etc/x.tsx" }, config, apply)).toMatchObject({ ok: false });
    expect(await suggestCodeChange(root, request, {}, apply)).toMatchObject({
      ok: false,
      error: expect.stringContaining("API key"),
    });
  });
});

describe("writeCodeChange", () => {
  it("undoes the write when the file doesn't compile", async () => {
    const apply = createApplyService(root);
    const plan = apply.planRewrite("src/Welcome.tsx", BEFORE.replace("New project", "Create"));
    if ("error" in plan) throw new Error(plan.error);
    const result = await writeCodeChange(apply, plan.planId, async () => {
      throw new Error("Transform failed\nmore");
    });
    expect(result).toMatchObject({ ok: false, undone: true, error: expect.stringContaining("Transform failed") });
    expect(read()).toBe(BEFORE);
  });
});

describe("applyEdits", () => {
  it("replaces exact, unique snippets only", () => {
    expect(applyEdits("a b c", [{ search: "b", replace: "B" }])).toEqual({ ok: true, code: "a B c" });
    expect(applyEdits("a b c", [{ search: "x", replace: "y" }])).toMatchObject({
      ok: false,
      error: expect.stringContaining("not in the file"),
    });
    expect(applyEdits("a a", [{ search: "a", replace: "y" }])).toMatchObject({
      ok: false,
      error: expect.stringContaining("more than once"),
    });
    expect(applyEdits("a", [])).toMatchObject({ ok: false });
  });
});

describe("runChecks", () => {
  const run = (after: string, before = BEFORE) =>
    runChecks({
      root,
      file: "src/Welcome.tsx",
      absolute: path.join(root, "src/Welcome.tsx"),
      before,
      after,
      packages: new Set(["react"]),
    });
  const problems = async (after: string, before?: string) =>
    (await run(after, before)).filter((c) => c.status === "fail").flatMap((c) => c.problems.map((p) => `${c.id}: ${p}`));

  it("fails code that doesn't parse", async () => {
    expect((await run("export default function ( {"))[0]).toMatchObject({ id: "parse", status: "fail" });
  });

  it("catches hooks used conditionally or in callbacks, listeners never removed, and missing keys", async () => {
    const found = (
      await problems(`import { useEffect, useState } from "react";
export default function Welcome({ on }: { on: boolean }) {
  if (on) { const [a] = useState(0); }
  const go = () => useState(1);
  useEffect(() => { document.addEventListener("keydown", go); }, []);
  return <ul>{[1].map((n) => <li>{n}</li>)}</ul>;
}
`)
    ).join("\n");
    expect(found).toMatch(/react: useState\(\) is called conditionally/);
    expect(found).toMatch(/react: useState\(\) is called inside a nested function/);
    expect(found).toMatch(/react: useEffect adds an event listener/);
    expect(found).toMatch(/react: list items rendered with .map\(\) need a key/);
  });

  it("catches unsafe code, unknown imports and removed exports", async () => {
    const found = (
      await problems(`import axios from "axios";
import x from "./missing";
function Welcome() {
  fetch("/x");
  window.location.href = "/y";
  return <a href="/z" target="_blank"><div dangerouslySetInnerHTML={{ __html: "" }} /></a>;
}
`)
    ).join("\n");
    for (const expected of [
      "axios",
      "./missing",
      'removes the export "default"',
      "network call",
      "navigation",
      "dangerouslySetInnerHTML",
      "noopener",
    ]) {
      expect(found).toContain(expected);
    }
  });

  it("catches accessibility mistakes", async () => {
    const found = (
      await problems(`export default function Welcome() {
  return <div>
    <button aria-haspopup="menu">New project</button>
    <div onClick={() => {}}>x</div>
    <img src="a.png" />
    <input />
    <ul role="menu"><li>Blank</li></ul>
  </div>;
}
`)
    ).join("\n");
    for (const expected of [
      'without type="button"',
      "aria-haspopup without aria-expanded",
      "<div> with onClick",
      "<img> without alt",
      "<input> without a label",
      'role="menu" without',
    ]) {
      expect(found).toContain(expected);
    }
  });

  it("blames only what the change adds", async () => {
    const messy = `export default function Welcome() {\n  return <img src="a.png" />;\n}\n`;
    expect(await problems(messy.replace("a.png", "b.png"), messy)).toEqual([]);
  });

  it("type-checks with the project's TypeScript, counting only new errors", async () => {
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.symlinkSync(path.dirname(require.resolve("typescript/package.json")), path.join(root, "node_modules/typescript"));
    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx", noEmit: true } }),
    );
    const checks = await run(
      `export default function Welcome() {\n  const n: number = "one";\n  return <button type="button">{n}</button>;\n}\n`,
    );
    const types = checks.find((c) => c.id === "types");
    expect(types?.status).toBe("fail");
    expect(types?.problems.join()).toContain("not assignable to type 'number'");
  });

  // Version 7 has another API; both run on the layout Vite's template makes.
  describe.each([
    ["5", __dirname],
    ["7", path.resolve(__dirname, "../../../test/typescript-7")],
  ])("with TypeScript %s", (major, from) => {
    const install = () => {
      fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });
      const found = path.dirname(require.resolve("typescript/package.json", { paths: [from] }));
      expect(JSON.parse(fs.readFileSync(path.join(found, "package.json"), "utf8")).version.split(".")[0]).toBe(major);
      fs.symlinkSync(found, path.join(root, "node_modules/typescript"));
    };
    const types = async (after: string, before?: string) => (await run(after, before)).find((c) => c.id === "types");
    const page = (inside: string) => `export default function Welcome() {\n  return (\n    <main>${inside}</main>\n  );\n}\n`;
    beforeEach(() => {
      install();
      fs.writeFileSync(
        path.join(root, "tsconfig.json"),
        JSON.stringify({ files: [], references: [{ path: "./tsconfig.node.json" }, { path: "./tsconfig.app.json" }] }),
      );
      fs.writeFileSync(path.join(root, "tsconfig.node.json"), JSON.stringify({ compilerOptions: { noEmit: true }, include: ["vite.config.ts"] }));
      fs.writeFileSync(
        path.join(root, "tsconfig.app.json"),
        JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx", noEmit: true, types: [], moduleResolution: "bundler", module: "esnext" }, include: ["src"] }),
      );
      fs.writeFileSync(
        path.join(root, "src/env.d.ts"),
        `declare module "react/jsx-runtime" {\n  export namespace JSX {\n    interface IntrinsicElements { main: { children?: unknown }; p: { children?: unknown; id?: string } }\n  }\n  export const jsx: unknown;\n  export const jsxs: unknown;\n}\n`,
      );
    });

    it("lets an element be added, with the settings of the config that covers the file", async () => {
      expect(await types(page("<p>One</p>\n<p>Two</p>"), page("<p>One</p>"))).toMatchObject({ status: "pass", problems: [], note: "tsconfig.app.json" });
    });

    it("finds a new type error and its line, and leaves earlier ones alone", async () => {
      const wrong = page("\n<p id={5}>One</p>");
      expect(await types(wrong, page("\n<p>One</p>"))).toMatchObject({
        status: "fail",
        problems: [expect.stringMatching(/'number' is not assignable to type 'string'.*\(line 4\)/)],
      });
      expect(await types(wrong.replace("One", "Two"), wrong)).toMatchObject({ status: "pass" });
    });
  });

  it("skips the types instead of failing when TypeScript can't be used", async () => {
    fs.mkdirSync(path.join(root, "node_modules/typescript"), { recursive: true });
    fs.writeFileSync(path.join(root, "node_modules/typescript/package.json"), JSON.stringify({ name: "typescript", version: "7.0.2", main: "index.js" }));
    fs.writeFileSync(path.join(root, "node_modules/typescript/index.js"), `exports.version = "7.0.2";\n`);
    const checks = await run("export default function Welcome() {\n  return <p>Hi</p>;\n}\n");
    expect(checks.find((c) => c.id === "types")).toMatchObject({ status: "skipped", note: "types can't be checked with TypeScript 7.0.2; 7.1 or newer can" });
  });

  it("reads a file again when it changed since the last type check", async () => {
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.symlinkSync(path.dirname(require.resolve("typescript/package.json")), path.join(root, "node_modules/typescript"));
    const code = `import { count } from "./count";\nexport const n: number = count;\n`;
    const types = async () => (await run(code, "")).find((c) => c.id === "types");
    fs.writeFileSync(path.join(root, "src/count.ts"), `export const count = 1;\n`);
    expect((await types())?.status).toBe("pass");
    fs.writeFileSync(path.join(root, "src/count.ts"), `export const count = "one";\n`);
    expect((await types())?.problems.join()).toContain("not assignable to type 'number'");
  });
});

describe("gatherCodeContext", () => {
  it("reads the team's rules, matching skills, repo facts, the pattern and an example from the codebase", () => {
    fs.writeFileSync(path.join(root, "AGENTS.md"), "Buttons always use the Button component.");
    fs.mkdirSync(path.join(root, ".claude/skills/menus"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".claude/skills/menus/SKILL.md"),
      "---\nname: menus\ndescription: How we build dropdown menus\n---\nUse Popover.",
    );
    fs.mkdirSync(path.join(root, ".claude/skills/billing"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".claude/skills/billing/SKILL.md"),
      "---\nname: billing\ndescription: Stripe invoices\n---\nNever.",
    );
    fs.writeFileSync(path.join(root, "src/Menu.tsx"), '<button aria-haspopup="menu" />');
    const ctx = gatherCodeContext(root, path.join(root, "src/Welcome.tsx"), "make it a dropdown menu");
    expect(ctx.text).toContain("Buttons always use the Button component.");
    expect(ctx.text).toContain("Use Popover.");
    expect(ctx.text).not.toContain("Stripe");
    expect(ctx.text).toContain("React ^18.3.1");
    expect(ctx.used).toEqual(
      expect.arrayContaining(["AGENTS.md", "skill: menus", "Dropdown menu pattern", "example: src/Menu.tsx"]),
    );
    expect(ctx.packages.has("react")).toBe(true);
  });

  it("matches built-in patterns to requests", () => {
    expect(patternFor("turn this into a dropdown")?.name).toBe("Dropdown menu");
    expect(patternFor("open a modal on click")?.name).toBe("Modal dialog");
    expect(patternFor("make it bigger")).toBeNull();
  });
});

describe("checkSyntax", () => {
  it("accepts TSX and reports broken code", () => {
    expect(checkSyntax(BEFORE, "a.tsx")).toBeNull();
    expect(checkSyntax("const x = <div", "a.tsx")).toMatch(/./);
  });
});

it("rotates on a rejected edit and refuses to plan if review is malformed", async () => {
  const api = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ summary: "bad", edits: [] }))
    .mockResolvedValueOnce(reply({ summary: "menu", edits: GOOD_EDITS }))
    .mockResolvedValueOnce(reply({}))
    .mockResolvedValueOnce(reply({ verdict: "approve", issues: [{ severity: "unknown" }] }));
  vi.stubGlobal("fetch", api);
  const result = await suggestCodeChange(root, request, { ...config, fallbacks: [{ model: "repair" }, { model: "third" }] }, createApplyService(root));
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining("review") });
  expect(api.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model)).toEqual(["test-model", "repair", "repair", "third"]);
  expect(read()).toBe(BEFORE);
});

it("refuses to plan against source changed during the review", async () => {
  const updated = BEFORE.replace("New project", "My change");
  vi.stubGlobal("fetch", vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ summary: "menu", edits: GOOD_EDITS }))
    .mockImplementationOnce(async () => {
      fs.writeFileSync(path.join(root, request.file), updated);
      return reply(APPROVE);
    }));
  expect(await suggestCodeChange(root, request, config, createApplyService(root)))
    .toMatchObject({ ok: false, error: expect.stringContaining("changed during generation") });
  expect(read()).toBe(updated);
});
