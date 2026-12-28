import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesignChange, DesignRequest, DesignSystem } from "@point-edit/core";
import { compileUtilities, createApplyService, createDesignService, readAppTheme } from "../src/index";

let root: string;
const write = (file: string, code: string) => {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, code);
};

const CSS = `@import "tailwindcss";
@import "./theme.css";
/* @theme { --color-ghost: red; } */
:root { --primary: #e11d48; }
.legacy { color: #64748b; border-radius: 10px }
`;
const THEME = `@theme {
  --color-brand: var(--primary);
  --color-unused: #00ff00;
  --radius-card: 1.25rem;
}
@utility tap { min-height: 44px; }
`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-design-"));
  fs.symlinkSync(path.resolve(import.meta.dirname, "../../../node_modules"), path.join(root, "node_modules"));
  write("src/index.css", CSS);
  write("src/theme.css", THEME);
  write(
    "src/Button.tsx",
    `import type { ReactNode } from "react";
type Props = { label: string; icon?: ReactNode; size?: "s" | "m" };
export function Button({ label, size = "m" }: Props) {
  return <button className="rounded-lg bg-brand px-4 hover:bg-brand/90">{label}</button>;
}
`,
  );
  write(
    "src/Card.tsx",
    `import { Button as Action } from "./Button";
import { memo } from "react";
function Card() {
  return (
    <div className={\`rounded-lg p-4
      text-slate-500 \${1}\`}>
      A rounded card
      <Action label="a" /><Action label="b" />
    </div>
  );
}
export default memo(Card);
`,
  );
  write(
    "src/App.tsx",
    `import { lazy } from "react";
const Card = lazy(() => import("@/Card"));
export default function App() {
  return <main className="rounded-lg"><Card /><p className="rounded-md text-slate-500 bg-slate-50 text-white" title="not rounded at all" /></main>;
}
`,
  );
  write("src/main.tsx", `import { createRoot } from "react-dom/client";\nimport App from "./App";\ncreateRoot(document.body).render(<App />);\n`);
  write("src/Card.test.tsx", `import Card from "./Card";\nexport const T = () => <Card className="rounded-3xl" />;\n`);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const ask = async (service: ReturnType<typeof createDesignService>, body: DesignRequest): Promise<DesignSystem> => {
  const r = await service.handle(body);
  if (!r.ok) throw new Error(r.error);
  if (!("system" in r)) throw new Error("no system");
  return r.system;
};
const read = () => ask(createDesignService(root), { action: "read" });
const style = (s: DesignSystem, kind: string, name: string) => s.styles.find((x) => x.kind === kind && x.name === name);
const component = (s: DesignSystem, name: string) => s.components.find((x) => x.name === name)!;

describe("the app's theme", () => {
  it("is read through imports, with variables filled in and comments left out", () => {
    const { values, own } = readAppTheme(root);
    expect(values.get("--color-brand")).toBe("#e11d48");
    expect(values.get("--color-slate-500")).toMatch(/^oklch/);
    expect([...own].sort()).toEqual(["--color-brand", "--color-unused", "--radius-card"]);
  });

  it("is used for classes the page has no CSS for yet, and follows changes", async () => {
    const css = await compileUtilities(["bg-brand", "rounded-card", "tap"], root);
    expect(css).toContain(".bg-brand");
    expect(css).toContain(".rounded-card");
    expect(css).toContain("44px");
    expect(css).not.toContain(".legacy");
    expect(await compileUtilities(["bg-late"], root)).not.toContain(".bg-late");
    write("src/theme.css", THEME.replace("--color-unused", "--color-late"));
    expect(await compileUtilities(["bg-late"], root)).toContain(".bg-late");
  });

  it("falls back to Tailwind's own while the app's doesn't compile", async () => {
    write("src/theme.css", `@plugin "./missing.js";`);
    expect(await compileUtilities(["p-4"], root)).toContain(".p-4");
    // Only what's asked for: what was asked before would override the app's own responsive classes.
    expect(await compileUtilities(["m-2"], root)).not.toContain(".p-4");
  });

  it("clears a group with `initial`", () => {
    write("src/theme.css", `@theme { --color-*: initial; --color-ink: #111; }`);
    const colors = [...readAppTheme(root).values.keys()].filter((k) => k.startsWith("--color-"));
    expect(colors).toEqual(["--color-ink"]);
  });
});

describe("components", () => {
  it("are found with who renders them, through aliases, renames and lazy imports", async () => {
    const s = await read();
    expect(s.components.map((c) => [c.name, c.count])).toEqual([
      ["Button", 2],
      ["App", 1],
      ["Card", 1],
    ]);
    expect(component(s, "Button").uses[0]).toMatchObject({ file: "src/Card.tsx", line: 8 });
  });

  it("can be shown alone only when exported and nothing is missing", async () => {
    const s = await read();
    expect(component(s, "Button")).toMatchObject({ required: ["label"], exported: "Button" });
    expect(component(s, "Button").previewUrl).toBeUndefined();
    expect(component(s, "Card")).toMatchObject({ required: [], exported: "default", previewUrl: "/src/Card.tsx" });
  });

  it("aren't shown alone when importing them starts the app, or when their types are elsewhere", async () => {
    write("src/Root.tsx", `import { createRoot } from "react-dom/client";\nexport const Root = () => <p />;\ncreateRoot(document.body);\n`);
    write("src/Far.tsx", `import type { P } from "./types";\nexport const Far = (props: P) => <p {...props} />;\n`);
    const s = await read();
    expect(component(s, "Root").previewUrl).toBeUndefined();
    expect(component(s, "Far")).toMatchObject({ required: ["props"], previewUrl: undefined });
  });
});

describe("styles", () => {
  it("are counted with their places, not from text or tests", async () => {
    const s = await read();
    expect(style(s, "color", "brand")).toMatchObject({ count: 2, from: "app", value: "#e11d48" });
    expect(style(s, "color", "unused")).toMatchObject({ count: 0, from: "app" });
    expect(style(s, "color", "slate-500")!.uses[1]).toMatchObject({ file: "src/Card.tsx", line: 6 });
    expect(style(s, "radius", "lg")!.count).toBe(3);
    expect(style(s, "radius", "default")).toBeUndefined();
    expect(style(s, "radius", "3xl")).toBeUndefined();
    expect(style(s, "spacing", "4")).toMatchObject({ count: 2, px: 16 });
  });

  it("point out values that are nearly another one", async () => {
    const s = await read();
    expect(style(s, "color", "#64748b")).toMatchObject({ from: "code", like: "slate-500" });
    expect(style(s, "radius", "md")!.like).toBe("lg");
    expect(style(s, "radius", "lg")!.like).toBeUndefined();
    expect(style(s, "color", "slate-50")!.like).toBeUndefined();
  });

  it("survive a file that doesn't parse", async () => {
    write("src/Broken.tsx", "export default function (");
    expect((await read()).components).toHaveLength(3);
  });
});

describe("approvals", () => {
  const files = () => fs.readdirSync(path.join(root, ".point-edit/design"));

  it("are one file each, and can be taken back", async () => {
    const service = createDesignService(root);
    await ask(service, { action: "approve", kind: "radius", name: "md", approved: true });
    const s = await ask(service, { action: "approve", kind: "component", name: "Card", file: "src/Card.tsx", approved: true });
    expect(files()).toHaveLength(2);
    expect(component(s, "Card").approved).toMatchObject({ changed: false, at: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
    // An approved value isn't a mistake, however rare.
    expect(style(s, "radius", "md")!.like).toBeUndefined();
    const after = await ask(service, { action: "approve", kind: "radius", name: "md", approved: false });
    expect(style(after, "radius", "md")!.approved).toBeUndefined();

    // Taken back before the first is saved: the last one asked for stands.
    const [, last] = await Promise.all([true, false].map((approved) => ask(service, { action: "approve", kind: "radius", name: "md", approved })));
    expect(style(last, "radius", "md")!.approved).toBeUndefined();
    expect(style(await ask(service, { action: "read" }), "radius", "md")!.approved).toBeUndefined();
    expect(files()).toHaveLength(1);
  });

  it("notice changes, but not reformatting or moving", async () => {
    const service = createDesignService(root);
    await ask(service, { action: "approve", kind: "component", name: "Card", file: "src/Card.tsx", approved: true });
    await ask(service, { action: "approve", kind: "color", name: "brand", approved: true });
    const code = fs.readFileSync(path.join(root, "src/Card.tsx"), "utf8");
    write("src/ui/Card.tsx", code.replace("    <div", "      <div"));
    fs.rmSync(path.join(root, "src/Card.tsx"));
    let s = await ask(service, { action: "read" });
    expect(component(s, "Card")).toMatchObject({ file: "src/ui/Card.tsx", approved: { changed: false } });
    write("src/ui/Card.tsx", code.replace("p-4", "p-6"));
    write("src/index.css", CSS.replace("#e11d48", "#0000ff"));
    s = await ask(service, { action: "read" });
    expect(component(s, "Card").approved!.changed).toBe(true);
    expect(style(s, "color", "brand")!.approved!.changed).toBe(true);
    s = await ask(service, { action: "approve", kind: "component", name: "Card", file: "src/ui/Card.tsx", approved: true });
    expect(component(s, "Card").approved!.changed).toBe(false);
    expect(files()).toHaveLength(2);
  });

  it("refuse what isn't in the code, and never write outside their folder", async () => {
    const service = createDesignService(root);
    expect(await service.handle({ action: "approve", kind: "color", name: "../../evil", approved: true })).toMatchObject({ ok: false });
    expect(await service.handle({ action: "approve", kind: "../x" as "color", name: "brand", approved: true })).toMatchObject({ ok: false });
    expect(fs.existsSync(path.join(root, ".point-edit"))).toBe(false);
  });

  it("skip a file left in conflict by a merge", async () => {
    write(".point-edit/design/color-brand-000000.json", "<<<<<<< HEAD\n{");
    expect(style(await read(), "color", "brand")!.approved).toBeUndefined();
  });
});

describe("changes", () => {
  const at = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
  const service = () => createDesignService(root, createApplyService(root));
  const plan = async (change: DesignChange, s = service()) => {
    const r = await s.handle({ action: "plan", change });
    if (!r.ok) return { error: r.error, files: [] as string[], notes: "", summary: "", write: () => Promise.reject(new Error(r.error)) };
    if (!("planId" in r)) throw new Error("no plan");
    return {
      error: "",
      summary: r.summary,
      files: r.files.map((f) => f.file),
      notes: r.review.issues.map((i) => i.message).join(" "),
      write: async () => {
        const w = await s.handle({ action: "write", planId: r.planId });
        if (!w.ok || !("action" in w) || w.action !== "write") throw new Error(JSON.stringify(w));
        return { applyId: w.applyId };
      },
    };
  };
  const snapshot = () => ["src/index.css", "src/theme.css", "src/Button.tsx", "src/Card.tsx", "src/App.tsx", "src/Card.test.tsx"].map(at);

  it("replace every use, keep variants and opacity, and undo exactly", async () => {
    const before = snapshot();
    const s = service();
    const p = await plan({ do: "replace", kind: "color", name: "brand", with: "slate-500" }, s);
    expect(p.summary).toBe("Use slate-500 instead of brand in 2 places");
    expect(snapshot()).toEqual(before);
    const { applyId } = (await p.write()) as { applyId: string };
    expect(at("src/Button.tsx")).toContain("rounded-lg bg-slate-500 px-4 hover:bg-slate-500/90");
    expect(await s.handle({ action: "undo", applyId })).toMatchObject({ ok: true });
    expect(snapshot()).toEqual(before);
  });

  it("replace corners and spacing on one side, negative, important and without a size", async () => {
    write("src/Odd.tsx", `export const Odd = () => <i className="rounded rounded-t-md! md:-mt-4 p-[15px] space-x-4 rounded-md" />;\n`);
    await (await plan({ do: "replace", kind: "radius", name: "md", with: "default" })).write();
    await (await plan({ do: "replace", kind: "spacing", name: "4", with: "6" })).write();
    await (await plan({ do: "replace", kind: "spacing", name: "[15px]", with: "4" })).write();
    await (await plan({ do: "replace", kind: "radius", name: "default", with: "xl" })).write();
    expect(at("src/Odd.tsx")).toContain('"rounded-xl rounded-t-xl! md:-mt-6 p-4 space-x-6 rounded-xl"');
  });

  it("replace a value written out in CSS with the theme's variable, but not where only code reads it", async () => {
    write("src/Chart.tsx", `export const Chart = () => { const c = "#64748b"; return <svg stroke="#64748b" style={{ color: "#64748b" }}><Lib color="#64748b" data-c={c} /></svg>; };\n`);
    const p = await plan({ do: "replace", kind: "color", name: "#64748b", with: "slate-500" });
    expect(p.summary).toContain("3 places");
    expect(p.notes).toContain("src/Chart.tsx:1");
    await p.write();
    expect(at("src/index.css")).toContain("color: var(--color-slate-500); border-radius: 10px");
    expect(at("src/Chart.tsx")).toBe(
      `export const Chart = () => { const c = "#64748b"; return <svg stroke="var(--color-slate-500)" style={{ color: "var(--color-slate-500)" }}><Lib color="#64748b" data-c={c} /></svg>; };\n`,
    );
  });

  it("create in the app's theme, which then compiles", async () => {
    const p = await plan({ do: "create", kind: "color", name: "accent", value: "#0ea5e9" });
    expect(p.files).toEqual(["src/theme.css"]);
    await p.write();
    expect(at("src/theme.css")).toBe(THEME.replace("1.25rem;\n", "1.25rem;\n  --color-accent: #0ea5e9;\n"));
    expect(await compileUtilities(["bg-accent"], root)).toContain("#0ea5e9");
  });

  it("create a theme where there's none, and after a last line without a semicolon", async () => {
    write("src/theme.css", "");
    await (await plan({ do: "create", kind: "radius", name: "card", value: "20px" })).write();
    expect(at("src/index.css")).toContain('@import "./theme.css";\n\n@theme {\n  --radius-card: 20px;\n}\n');
    write("src/index.css", `@import "tailwindcss";\n@theme { --color-a: #111 /* dark; */ }\n`);
    await (await plan({ do: "create", kind: "color", name: "ink", value: "#222" })).write();
    expect([...readAppTheme(root).own].sort()).toEqual(["--color-a", "--color-ink"]);
    expect(readAppTheme(root).values.get("--color-a")).toBe("#111");
  });

  it("name a value that was written out, and use the name", async () => {
    const p = await plan({ do: "create", kind: "color", name: "muted", value: "#64748b", instead: "#64748b" });
    await p.write();
    expect(at("src/index.css")).toContain("color: var(--color-muted)");
    expect(readAppTheme(root).values.get("--color-muted")).toBe("#64748b");
  });

  it("refuse names and values that wouldn't work", async () => {
    for (const [change, why] of [
      [{ do: "create", kind: "color", name: "brand", value: "#fff" }, "already"],
      [{ do: "create", kind: "color", name: "sm", value: "#fff" }, "something else"],
      [{ do: "create", kind: "color", name: "center", value: "#fff" }, "something else"],
      [{ do: "create", kind: "radius", name: "t", value: "4px" }, "something else"],
      [{ do: "create", kind: "color", name: "Bad Name", value: "#fff" }, "lowercase"],
      [{ do: "create", kind: "color", name: "x", value: "red; } body { display: none" }, "isn't a color"],
      [{ do: "edit", kind: "radius", name: "card", value: "big" }, "isn't a corner"],
      [{ do: "edit", kind: "spacing", name: "4", value: "20px" }, "multiple"],
      [{ do: "replace", kind: "color", name: "brand", with: "nope" }, "no color called nope"],
    ] as [DesignChange, string][])
      expect((await plan(change)).error).toContain(why);
  });

  it("edit where the value really is, leaving dark mode alone", async () => {
    write("src/index.css", `${CSS}.dark { --primary: #fb7185; }\n`);
    const p = await plan({ do: "edit", kind: "color", name: "brand", value: "#4f46e5" });
    expect(p.notes).toContain("under .dark stays");
    await p.write();
    expect(at("src/theme.css")).toBe(THEME);
    expect(at("src/index.css")).toContain(":root { --primary: #4f46e5; }");
    expect(at("src/index.css")).toContain(".dark { --primary: #fb7185; }");
  });

  it("edit one of Tailwind's own by overriding it, and reset it by deleting", async () => {
    await (await plan({ do: "edit", kind: "radius", name: "lg", value: "10px" })).write();
    let s = await read();
    expect(style(s, "radius", "lg")).toMatchObject({ value: "10px", from: "app", overrides: true });
    const p = await plan({ do: "delete", kind: "radius", name: "lg" });
    expect(p.summary).toContain("back to Tailwind's 0.5rem");
    await p.write();
    s = await read();
    expect(style(s, "radius", "lg")).toMatchObject({ value: "0.5rem", from: "tailwind", count: 3 });
    expect(at("src/theme.css")).toBe(THEME);
  });

  it("delete an unused value with its approval", async () => {
    const s = service();
    await ask(s, { action: "approve", kind: "color", name: "unused", approved: true });
    const p = await plan({ do: "delete", kind: "color", name: "unused" }, s);
    expect(p.files).toHaveLength(2);
    await p.write();
    expect(at("src/theme.css")).toBe(THEME.replace("  --color-unused: #00ff00;\n", ""));
    expect(fs.readdirSync(path.join(root, ".point-edit/design"))).toEqual([]);
  });

  it("delete one in use only with another to take its place, in tests and variables too", async () => {
    write("src/Card.test.tsx", `export const T = () => <i className="bg-brand" style={{ color: "var(--color-brand)" }} />;\n`);
    expect((await plan({ do: "delete", kind: "color", name: "brand" })).error).toContain("used in 4 places");
    const p = await plan({ do: "delete", kind: "color", name: "brand", with: "unused" });
    await p.write();
    expect(at("src/Card.test.tsx")).toContain(`className="bg-unused" style={{ color: "var(--color-unused)" }}`);
    expect(at("src/theme.css")).not.toContain("brand");
    expect(JSON.stringify(snapshot())).not.toMatch(/-brand/);
  });

  it("never delete while something would be left behind", async () => {
    const go = () => plan({ do: "delete", kind: "color", name: "brand", with: "unused" });
    const cases: [string, string, string][] = [
      ["src/page.mdx", `<p className="bg-brand">`, "src/page.mdx"],
      ["src/Broken.tsx", `export const X = ( "bg-brand"`, "doesn't parse"],
      [".point-edit/drafts/abc.tsx", `export default () => <p className="text-brand" />`, "draft"],
    ];
    for (const [file, code, why] of cases) {
      write(file, code);
      expect((await go()).error).toContain(why);
      fs.rmSync(path.join(root, file));
    }
    expect((await go()).error).toBe("");
    write("src/theme.css", THEME.replace("#00ff00", "var(--color-brand)"));
    expect((await go()).error).toContain("defined from brand");
  });

  it("warn about classes put together while the app runs", async () => {
    write("src/Dyn.tsx", "export const Dyn = ({ c = 'x' }) => <i className={`p-2 bg-${c} text-sm`} />;\n");
    expect((await plan({ do: "delete", kind: "color", name: "unused" })).notes).toContain("src/Dyn.tsx:1");
    expect((await plan({ do: "replace", kind: "radius", name: "md", with: "lg" })).notes).not.toContain("src/Dyn.tsx");
  });

  it("stop when a file changed after the review, and write nothing", async () => {
    const p = await plan({ do: "replace", kind: "radius", name: "lg", with: "xl" });
    write("src/Card.tsx", at("src/Card.tsx") + "// edited\n");
    const button = at("src/Button.tsx");
    await expect(p.write()).rejects.toThrow("changed after the review");
    expect(at("src/Button.tsx")).toBe(button);
  });

  it("delete a component only when nothing needs its file", async () => {
    expect((await plan({ do: "delete", kind: "component", name: "Button", file: "src/Button.tsx" })).error).toContain("used in 2 places");
    write("src/Old.tsx", "export function Old() {\n  return <p />;\n}\n");
    write("src/old.test.ts", `import { Old } from "./Old";\n`);
    expect((await plan({ do: "delete", kind: "component", name: "Old", file: "src/Old.tsx" })).error).toContain("src/old.test.ts still uses it");
    fs.rmSync(path.join(root, "src/old.test.ts"));
    await (await plan({ do: "delete", kind: "component", name: "Old", file: "src/Old.tsx" })).write();
    expect(fs.existsSync(path.join(root, "src/Old.tsx"))).toBe(false);
    expect((await plan({ do: "delete", kind: "component", name: "Old", file: "../../etc/x.tsx" })).error).toContain("isn't in");
  });
});
