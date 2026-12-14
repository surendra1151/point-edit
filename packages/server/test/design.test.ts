import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesignRequest, DesignSystem } from "@point-edit/core";
import { compileUtilities, createDesignService, readAppTheme } from "../src/index";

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
