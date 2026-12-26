import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFacts } from "../src/design/scan";
import { aliased, readAliases } from "../src/code/aliases";
import { runChecks } from "../src/code/checks";
import { gatherCodeContext, usesNextApp } from "../src/code/context";
import { classCandidates, compilePage } from "../src/tailwind";
import { createGuide } from "../src/code/guide";
import { looksOf, pickComponents, readUi } from "../src/compose/brief";
import { correctDraft } from "../src/compose/correct";

/** What a bigger project has and a small one doesn't: aliases, a folder of building blocks, pages made of sections. */
const APP: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { react: "19", next: "16" } }),
  "tsconfig.json": `{\n  // the app\n  "compilerOptions": { "jsx": "react-jsx", "paths": { "@/*": ["./src/*"], "~ui": ["./src/ui/index.ts"], "pkg/*": ["./node_modules/pkg/*"] }, },\n}`,
  "src/ui/index.ts": `export * from "./button";`,
  "src/ui/button.tsx": `const styles = cva("rounded", { variants: { variant: { default: "a", ghost: "b" }, size: { sm: "c", "icon-sm": "d" } } });\nexport function Button({ variant, size, onPick }: { variant?: string; size?: string; onPick?: (id: string) => void }) { return <button className={styles({ variant, size })} />; }`,
  "src/ui/badge.tsx": `type Props = { tone: "good" | "bad"; label: string };\nexport function Badge(props: Props) { return useRender({ defaultTagName: "span", props }); }`,
  "src/ui/field.tsx": `export function Field({ name }: { name: string }) { return <input name={name} />; }`,
  "src/parts/shell.tsx": `import { useState } from "react";\nexport function Shell({ children }: { children: React.ReactNode }) { const [open] = useState(true); return <main>{open && children}</main>; }`,
  "src/parts/film.tsx": `export function Film({ compact }: { compact?: boolean }) { return <p>{compact}</p>; }`,
  "src/parts/orders.tsx": `import { useEffect } from "react";\nimport { Button } from "@/ui/button";\nexport function Orders({ id }: { id: string }) {\n  useEffect(() => { fetch("/api/" + id); }, [id]);\n${"  // loads and sorts the orders of one customer\n".repeat(20)}  if (!id) return <p>none</p>;\n  return <section className="rounded-2xl border p-5">\n    <h2 className="font-medium">Orders of this customer, newest first, with what is still to be paid</h2>\n    <Button size="sm" variant="ghost" />\n    <button className="underline">all</button><button className="underline">none</button>\n    <select className="h-8 rounded-lg border px-2 text-sm" /><p>Pick one to see where it is now and when it arrives.</p>\n  </section>;\n}`,
  "src/parts/plan.tsx": `import { Button } from "@/ui/button";\nexport function Plan({ name }: { name: string }) { return <div><Button size="sm" /><Film compact />{name}<select className="h-8 rounded-lg border bg-black px-2 text-sm" /><select className="italic" /><select className="italic" /></div>; }`,
  "src/app/page.tsx": `import { Shell } from "@/parts/shell";\nexport default function Page() { return <Shell><Orders id="1" /><Plan name="x" /><Button /></Shell>; }`,
};
let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-next-")));
  for (const [file, code] of Object.entries(APP)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), code);
  }
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const safety = async (source: string, extraFiles = new Map<string, string>()) => {
  const file = "src/parts/New.tsx";
  const after = `import { Button } from "${source}";\nexport default function New() { return <Button />; }`;
  const checks = await runChecks({ root, file, absolute: path.join(root, file), before: "", after, packages: new Set(["react"]), extraFiles });
  return checks.find((c) => c.id === "safety")!.problems;
};

describe("the project's own import paths", () => {
  it("are accepted when the file is there", async () => {
    expect(await safety("@/ui/button")).toEqual([]);
    expect(await safety("~ui")).toEqual([]);
    expect(await safety("@/parts/Draft", new Map([[path.join(root, "src/parts/Draft.tsx"), ""]]))).toEqual([]);
  });
  it("are refused when it isn't, saying what is wrong", async () => {
    expect(await safety("@/ui/buttons")).toEqual([expect.stringContaining(`imports "@/ui/buttons", which doesn't exist`)]);
    // Neither a package, nor one hidden behind an alias.
    for (const other of ["lodash", "@other/ui", "pkg/button"]) expect(await safety(other)).toEqual([expect.stringContaining("isn't installed")]);
  });
  it("are read through extends, and the closest one wins", () => {
    fs.writeFileSync(path.join(root, "tsconfig.json"), `{ "extends": "./base" }`);
    fs.writeFileSync(path.join(root, "base.json"), JSON.stringify({ compilerOptions: { baseUrl: "./src", paths: { "@/*": ["*"], "@/ui/*": ["design/*"] } } }));
    expect(aliased(readAliases(root), "@/ui/x")).toEqual([path.join(root, "src/design/x"), path.join(root, "src/ui/x")]);
  });
  it("are none in a project without or with a broken config", () => {
    fs.writeFileSync(path.join(root, "tsconfig.json"), "{ oops");
    expect(readAliases(root)).toEqual([]);
    fs.rmSync(path.join(root, "tsconfig.json"));
    expect(readAliases(root)).toEqual([]);
  });
});

describe("what a bigger project offers", () => {
  const catalog = ["Badge(props: Props) — import Badge", "Button({ variant }) — import Button", "Field({ name }) — import Field", "Film({ compact }) — import Film", "Orders({ id }) — import Orders", "Plan({ name }) — import Plan", "Shell({ children }) — import Shell"];
  const offered = (topic: string) => pickComponents(catalog, readUi(root), topic).map((l) => l.split("(")[0]);
  it("puts its building blocks first, and leaves out page parts and what doesn't fit", () => {
    expect(offered("a list of members")).toEqual(["Button", "Badge", "Field"]);
    expect(offered("choose a plan")).toEqual(["Plan", "Button", "Badge", "Field"]);
    expect(offered("a page inside the shell")).toContain("Shell");
  });
  it("knows a component that makes its element with a call, but not any function with a capital", () => {
    const names = (code: string) => readFacts("a.tsx", code)!.components.map((c) => c.name);
    expect(names(APP["src/ui/badge.tsx"])).toEqual(["Badge"]);
    expect(names(`export function Total(rows: number[]) { return sum(rows); }`)).toEqual([]);
  });
  it("lists the choices a component takes", () => {
    const { options } = readUi(root);
    expect(options.get("Button")).toBe("variant: default | ghost; size: sm | icon-sm");
    expect(options.get("Badge")).toBe("tone: good | bad");
    expect(options.has("Field")).toBe(false);
  });
  it("takes the style of an element from what is typical, and leaves it to the component made for it", () => {
    const { controls } = readUi(root);
    expect(controls.has("button")).toBe(false);
    expect(controls.get("select")).toContain("h-8 rounded-lg border");
  });
  it("shows what the nearby file draws and where its parts come from, not how it loads", () => {
    const said = looksOf(APP["src/parts/orders.tsx"], "src/parts/orders.tsx", 700);
    expect(said).toContain(`import { Button } from "@/ui/button";`);
    expect(said).toContain("rounded-2xl border p-5");
    expect(said).not.toMatch(/fetch|useEffect|sorts/);
  });
});

describe("Next.js pages rendered on the server", () => {
  const fix = (code: string, client = true) => correctDraft(code, "New.tsx", "New", new Map(), client).code;
  const plain = "export default function New() { return <p>hi</p>; }";
  const clicks = `export default function New() { return <button type="button" onClick={() => {}}>hi</button>; }`;
  it("get the line that makes an interactive file work, once and only when needed", () => {
    expect(fix(clicks)).toBe(`"use client";\n\n${clicks}`);
    expect(fix(fix(clicks))).toBe(fix(clicks));
    expect(fix(`"use client"\n${clicks}`)).toBe(`"use client"\n${clicks}`);
    expect(fix(plain)).toBe(plain);
    expect(fix(clicks, false)).toBe(clicks);
    expect(fix("export default function New() { const [n] = useState(0); return <p>{n}</p>; }")).toMatch(/^"use client";\s+import \{ useState \} from "react";/);
  });
  it("are told apart from other projects", () => {
    const text = () => gatherCodeContext(root, path.join(root, "src/New.tsx"), "x").text;
    expect(usesNextApp(root)).toBe(true);
    expect(text()).toContain('"use client"');
    fs.rmSync(path.join(root, "src/app"), { recursive: true });
    expect(usesNextApp(root)).toBe(false);
    expect(text()).not.toContain("App Router");
  });
});

describe("colors", () => {
  const problems = async (code: string) => {
    fs.writeFileSync(path.join(root, "src/app/globals.css"), ":root { --ink: #112233; --brand: #ff0066; }");
    return (await createGuide(root)()).check("src/New.tsx", code).problems;
  };
  it.each([
    ["in a list to show", `const rows = [{ name: "ink", hex: "#112233" }]; export default function New() { return <ul>{rows.map((r) => <li key={r.name} style={{ background: r.hex }}>{r.hex}</li>)}</ul>; }`],
    ["to edit", `export default function New() { const [hex, setHex] = useState("#112233"); return <input value={hex} placeholder="#ff0066" style={{ background: hex }} onChange={(e) => setHex(e.target.value)} />; }`],
    ["as sample props", `export default function New({ initial = [{ hex: "#112233" }] }) { const [tokens] = useState(initial); return <p style={{ color: tokens[0].hex }}>{tokens.length}</p>; }`],
  ])("are left alone %s", async (_, code) => expect(await problems(code)).toEqual([]));
  it.each([
    ["written in a style", `export default function New() { return <p style={{ color: "#112233" }}>x</p>; }`],
    ["kept in a constant", `const INK = "#112233"; export default function New() { return <p style={{ color: INK }}>x</p>; }`],
    ["chosen from a map", `const TONES = { ok: "#112233" }; export default function New({ s = "ok" }) { const tone = TONES[s]; return <p style={{ color: tone }}>x</p>; }`],
    ["in a shared style", `const card = { background: "#112233" }; export default function New() { return <div style={{ ...card, padding: 4 }} />; }`],
    ["returned by a helper", `function toneOf(s) { return s ? "#112233" : "red"; } export default function New() { return <p style={{ color: toneOf(1) }}>x</p>; }`],
    ["as a default", `export default function New({ accent = "#112233" }) { return <svg><path fill={accent} /></svg>; }`],
    ["given to a component", `export default function New() { return <Badge color="#112233" />; }`],
  ])("have to be the project's when %s", async (_, code) => expect(await problems(code)).toEqual([expect.stringContaining("Use var(--ink) instead of #112233")]));
});

describe("the preview's stylesheet", () => {
  // This repository's own Tailwind.
  beforeEach(() => fs.symlinkSync(path.resolve(import.meta.dirname, "../../../node_modules"), path.join(root, "node_modules")));
  it("is the app's own, with Tailwind's base styles and its rules", async () => {
    fs.writeFileSync(path.join(root, "src/app/globals.css"), `@import "tailwindcss";\n@theme { --color-brand: #ff0066; }\n@layer base { body { @apply bg-brand; } }`);
    const css = (await compilePage(["p-4", "[&_td]:py-2"], root))!;
    expect(css).toMatch(/box-sizing:\s*border-box/);
    expect(css).toMatch(/body\s*\{\s*background-color/);
    expect(css).toContain(".p-4");
    expect(css).toMatch(/td\s*\{\s*padding-block/);
  });
  it("is left to the other way when the app has none, or it is broken", async () => {
    expect(await compilePage(["p-4"], root)).toBeNull();
    fs.writeFileSync(path.join(root, "src/app/globals.css"), `@import "tailwindcss";\n@import "./gone.css";`);
    expect(await compilePage(["p-4"], root)).toBeNull();
  });
  it("finds long class lists and classes for what is inside", () => {
    const long = `"${"p-1 ".repeat(150)}[&_td]:py-2 [&>svg]:size-3!"`;
    expect(classCandidates(long)).toEqual(expect.arrayContaining(["p-1", "[&_td]:py-2", "[&>svg]:size-3!"]));
  });
});
