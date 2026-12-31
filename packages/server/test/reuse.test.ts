import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplyService, createComposeService, suggestCodeChange } from "../src/index";
import { reuseFindings, reuseHabits, reuseRule } from "../src/code/reuse";

vi.mock("../src/compose/visual.js", () => ({
  verifyVisual: vi.fn(async () => ({ id: "layout", status: "pass", label: "Chromium", problems: [] })),
}));

const page = (name: string, body: string) => `import { Button } from "./ui/button";\nexport function ${name}() {\n  return <main>${body}</main>;\n}\n`;
const APP: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { react: "19" } }),
  "src/ui/button.tsx": `export function Button({ children }: { children: string }) {\n  return <button type="button">{children}</button>;\n}\n`,
  "src/Home.tsx": page("Home", "<Button>One</Button><Button>Two</Button>"),
  "src/Team.tsx": page("Team", "<Button>Invite</Button>"),
};
let root: string;
const write = (file: string, code: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), code);
};
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-reuse-")));
  for (const [file, code] of Object.entries(APP)) write(file, code);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});
const PLAIN = '<button type="button">Leave</button>';
const team = (body: string, more: Partial<Parameters<typeof reuseFindings>[1]> = {}) =>
  reuseFindings(root, { file: "src/Team.tsx", before: APP["src/Team.tsx"], after: page("Team", body), request: "add a way to leave", ...more });

describe("the project's way of doing a job", () => {
  it("is its own component when it nearly always uses that", () => {
    expect([...reuseHabits(root)]).toEqual([["button", { names: ["Button"], uses: 3, from: "src/ui/button.tsx" }]]);
    expect(reuseRule(root)).toContain("Button for buttons");
    expect(team(`<Button>Invite</Button>${PLAIN}`)).toEqual(['Line 3 adds a plain <button>. The project uses `Button` from "src/ui/button.tsx" for buttons, 3 times.']);
  });
  it("isn't settled while it does both, or has hardly done it", () => {
    write("src/Mixed.tsx", `export function Mixed() { return <p>${PLAIN}</p>; }`);
    expect(team(PLAIN)).toBeNull();
    fs.rmSync(path.join(root, "src/Mixed.tsx"));
    write("src/Home.tsx", page("Home", ""));
    expect(team(PLAIN)).toBeNull();
    expect(reuseRule(root)).toBe("");
  });
  it("isn't an icon that happens to have the name", () => {
    write("src/Nav.tsx", `import { Menu } from "acme-icons";\nexport function Nav() { return <p><Menu /><Menu /><Menu /></p>; }`);
    write("node_modules/acme-icons/package.json", JSON.stringify({ name: "acme-icons" }));
    expect(reuseHabits(root).has("menu")).toBe(false);
  });
  it("is the library's part for what is laborious to build, used before or not", () => {
    write("package.json", JSON.stringify({ dependencies: { react: "19", "acme-kit": "1" } }));
    write("node_modules/acme-kit/package.json", JSON.stringify({ name: "acme-kit", types: "index.d.ts" }));
    write("node_modules/acme-kit/index.d.ts", `export interface Element { type: string }\n${["Card", "Badge", "Menu", "Textarea"].map((n) => `export declare function ${n}(p: { children?: unknown }): Element;`).join("\n")}`);
    write("src/Kit.tsx", `import { Badge, Card } from "acme-kit";\nexport function Kit() { return <Card><Badge>1</Badge></Card>; }`);
    fs.symlinkSync(path.resolve(import.meta.dirname, "../../../node_modules/typescript"), path.join(root, "node_modules/typescript"));
    expect(team('<Button>Invite</Button><div role="menu"><button role="menuitem">Leave</button></div><textarea />'))
      .toEqual(['Line 3 adds a hand-built menu. The project\'s component library has `Menu` from "acme-kit".']);
  });
});

describe("more that is laborious to build", () => {
  beforeEach(() => {
    for (const name of ["Accordion", "Tooltip", "Dialog", "Drawer", "Breadcrumb"]) write(`src/ui/${name.toLowerCase()}.tsx`, `export function ${name}({ children }: { children: string }) {\n  return <div>{children}</div>;\n}\n`);
  });
  it.each([
    ['<details><summary>A</summary></details>', "accordion", "Accordion"],
    ['<span role="tooltip">A</span>', "tooltip", "Tooltip"],
    ['<nav aria-label="Breadcrumb"><ol /></nav>', "breadcrumb", "Breadcrumb"],
  ])("%s: the project has its own, though it's not used yet", (body, what, name) =>
    expect(team(body)).toEqual([`Line 3 adds a hand-built ${what}. The project has its own \`${name}\`.`]));
  it("names the one that was asked for first", () => {
    expect(team('<div role="dialog">A</div>', { request: "a drawer with filters" })![0]).toContain("its own `Drawer` or `Dialog`");
  });
  it("is fine by hand where there's none", () => {
    expect(team('<input type="range" /><nav aria-label="Main" /><p role="status" />')).toEqual([]);
  });
});

describe("a loading placeholder", () => {
  const row = '<div className="h-4 animate-pulse rounded" />';
  beforeEach(() => write("src/ui/skeleton.tsx", `export function Skeleton({ className }: { className?: string }) {\n  return <div className={className} />;\n}\n`));
  it("drawn by hand is noticed where the project has one", () => {
    expect(team(`<p aria-label="Loading">${row}</p>`, { request: "a placeholder while the list loads" })?.[0]).toContain("The project has its own `Skeleton`");
  });
  it("isn't a dot that pulses to say it's live", () => {
    expect(team(`<p>Live${row}</p>`, { request: "show it is live" })).toEqual([]);
  });
});

describe("what is left alone", () => {
  it.each([
    ["what was there, however it looks now", '<button type="button" className="big">Leave</button>', { before: page("Team", PLAIN) }],
    ["one whose text changed", '<button type="button">Go away</button>', { before: page("Team", PLAIN) }],
    ["an area to click", '<button type="button"><img src="a.png" alt="A" /></button>', {}],
    ["one with another role", '<button role="tab">A</button>', {}],
    ["one that gets its props from elsewhere", "<button {...props}>A</button>", {}],
    ["a file input", '<input type="file" />', {}],
  ])("%s", (_, body, more) => expect(team(body, more)).toEqual([]));
  it("a second one next to an old one is new", () => {
    expect(team(`${PLAIN}<button type="button">Really</button>`, { before: page("Team", PLAIN) })).toHaveLength(1);
  });
  it("where the components are made, and what was asked for by name", () => {
    expect(team(PLAIN, { file: "src/ui/link.tsx" })).toBeNull();
    expect(team(PLAIN, { request: "add a native button" })).toBeNull();
    expect(team(PLAIN, { request: "add a <button> to leave" })).toBeNull();
    expect(team("<button", {})).toBeNull();
  });
});

const reply = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
const APPROVE = { verdict: "approve", issues: [] };
const answers = (...list: unknown[]) => {
  const mock = vi.fn(async (_url: string, _init: RequestInit) => (list.length ? reply(list.shift()) : reply("nothing")));
  vi.stubGlobal("fetch", mock);
  return (call: number) => JSON.parse(String(mock.mock.calls[call][1].body)).messages.at(-1).content as string;
};
const config = { apiKey: "k", model: "m" };

describe("a change", () => {
  const edit = (add: string) => ({ summary: "Leave", edits: [{ search: "</main>", replace: `${add}</main>` }] });
  const run = () => suggestCodeChange(root, { request: "add a way to leave", file: "src/Team.tsx", line: 3, column: 10 }, config, createApplyService(root));
  const reuse = (r: Awaited<ReturnType<typeof run>>) => ("checks" in r ? r.checks?.find((c) => c.id === "reuse") : undefined);
  it("goes back once with what to use, and how to import it", async () => {
    const asked = answers(edit(PLAIN), APPROVE, edit("<Button>Leave</Button>"), APPROVE);
    const result = await run();
    expect(asked(2)).toContain('`Button` (import { Button } from "./ui/button")');
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(reuse(result)).toMatchObject({ status: "pass" });
  });
  it("is offered with a note when the AI keeps the plain one", async () => {
    answers(edit(PLAIN), APPROVE, edit(PLAIN), APPROVE);
    const result = await run();
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(reuse(result)?.advice).toHaveLength(1);
  });
  it("isn't lost when the next tries are worse", async () => {
    answers(edit(PLAIN), APPROVE);
    const result = await run();
    expect(result).toMatchObject({ ok: true, attempts: 1 });
    expect(reuse(result)?.advice).toHaveLength(1);
  });
  it("hears about it together with what else is wrong", async () => {
    const asked = answers(edit(`${PLAIN}<p dangerouslySetInnerHTML={{ __html: "x" }} />`), edit("<Button>Leave</Button>"), APPROVE);
    expect(await run()).toMatchObject({ ok: true, attempts: 2 });
    expect(asked(1)).toContain("dangerouslySetInnerHTML");
    expect(asked(1)).toContain("`Button`");
  });
});

describe("a new component", () => {
  const code = (body: string, top = "") => `${top}export default function Leave() {\n  return <section>${body}</section>;\n}\n`;
  const draft = () => createComposeService(root, config, createApplyService(root)).handle({ action: "draft", name: "Leave", description: "a way to leave the team" });
  const first = { name: "Leave", summary: "Leave", code: code(PLAIN) };
  it("goes back once, as a small fix", async () => {
    const asked = answers(first, { cause: "It writes out a button.", edits: [
      { before: "export default", after: 'import { Button } from "./ui/button";\nexport default' }, { before: PLAIN, after: "<Button>Leave</Button>" }] });
    const result = await draft();
    expect(asked(1)).toContain("`Button`");
    expect(result).toMatchObject({ ok: true, draft: { attempts: 2, code: expect.stringContaining("<Button>Leave</Button>") } });
  });
  it("is kept with a note when that doesn't work out", async () => {
    answers(first);
    const result = await draft();
    expect(result).toMatchObject({ ok: true, draft: { code: expect.stringContaining(PLAIN), status: "draft" } });
    expect(JSON.stringify(result)).toContain("adds a plain <button>");
    expect(vi.mocked(fetch).mock.calls.length).toBeLessThanOrEqual(3);
  });
});
