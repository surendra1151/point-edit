import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BlockKind } from "@point-edit/core";
import { page, project } from "./project.js";

const REPO = path.resolve(import.meta.dirname, "../../../node_modules");
const TYPES = 'import type { ReactNode, HTMLAttributes, ReactElement } from "react";\ntype Box = HTMLAttributes<HTMLElement>;\n';
/** A project with a library of its own, by its types: any library is read the same way. */
const start = (files: Record<string, string>, kit?: string) => {
  const p = project({ "src/A.tsx": page("<p>Hi</p>"), "package.json": JSON.stringify({ name: "x", dependencies: { react: "19", ...(kit ? { "some-kit": "1" } : { tailwindcss: "4" }) } }), ...files });
  if (kit) {
    const at = path.join(p.root, "node_modules");
    fs.unlinkSync(at);
    fs.mkdirSync(path.join(at, "some-kit"), { recursive: true });
    for (const name of ["react", "react-dom", "@types", "typescript", "csstype"]) fs.symlinkSync(path.join(REPO, name), path.join(at, name));
    fs.writeFileSync(path.join(at, "some-kit/package.json"), JSON.stringify({ name: "some-kit", version: "1.0.0", types: "index.d.ts" }));
    fs.writeFileSync(path.join(at, "some-kit/index.d.ts"), TYPES + kit);
  }
  const make = async (kind: BlockKind) => {
    const r = await p.compose.handle({ action: "new-element", element: { kind } });
    if (!r.ok || r.action !== "new-element") throw new Error(r.ok ? r.action : r.error);
    return r.draft;
  };
  return { ...p, make };
};
const USES = { "src/B.tsx": 'import { Button } from "some-kit";\n\nexport default function B() {\n  return <Button>Go</Button>;\n}\n', "src/D.tsx": 'import { Button } from "some-kit";\n\nexport default function D() {\n  return <Button>Stop</Button>;\n}\n' };
const BUTTON = "export declare const Button: (p: Box & { tone?: string }) => ReactNode;\n";

describe("blocks without a library", () => {
  it.each(["card", "accordion", "tabs", "modal", "tooltip"] as const)("%s goes on the page and passes the checks", async (kind) => {
    const p = start({});
    const r = await p.drop(kind, p.at("<p>"));
    p.write(r);
    const all = fs.readdirSync(path.join(p.root, "src"), { recursive: true }).filter((f) => /\.tsx$/.test(String(f))).map((f) => p.read(`src/${f}`)).join("\n");
    expect(all).toContain({ card: "<h3", accordion: "<details", tabs: 'role="tablist"', modal: "<dialog", tooltip: 'role="tooltip"' }[kind]);
  });

  it("tabs, which have state, get a file of their own", async () => {
    const p = start({});
    p.write(await p.drop("tabs", p.at("<p>")));
    expect(p.read()).toContain("<NewTabs />");
    expect(p.read()).toMatch(/import NewTabs from "\.\//);
  });

  it("look like the cards and colors of the project", async () => {
    const card = '<section className="rounded-3xl border border-line bg-paper p-8 mt-4 flex">';
    const p = start({
      "src/index.css": '@import "tailwindcss";\n@theme {\n  --color-line: #ddd;\n  --color-foreground: #111;\n  --color-muted-foreground: #666;\n  --color-paper: #fff;\n}\n',
      "src/C.tsx": `export default function C() {\n  return (\n    <div>\n      ${card}a</section>\n      ${card}b</section>\n    </div>\n  );\n}\n`,
    });
    const { code } = await p.make("card");
    expect(code).toContain('<div className="rounded-3xl border border-line bg-paper p-8">');
    expect(code).toContain("text-foreground");
    expect(code).toContain("text-muted-foreground");
    expect(code).not.toContain("slate");
  });

  it("work without Tailwind", async () => {
    const p = start({ "package.json": JSON.stringify({ name: "x", dependencies: { react: "19" } }) });
    for (const kind of ["card", "accordion", "tabs", "modal", "tooltip"] as const) expect((await p.make(kind)).code).not.toContain("className");
  });

  it("run in the browser in a Next.js app", async () => {
    const p = start({ "package.json": JSON.stringify({ name: "x", dependencies: { react: "19", next: "15", tailwindcss: "4" } }), "src/app/page.tsx": page("<p>Hi</p>") });
    const r = await p.drop("modal", p.at("<p>", {}, "src/app/page.tsx"));
    p.write(r);
    expect(p.read("src/app/page.tsx")).toContain("<NewModal />");
    expect(p.read("src/app/page.tsx")).not.toContain("onClick");
  });
});

describe("blocks with the project's library, though it hasn't used that part yet", () => {
  it("parts of one name", async () => {
    const kit = `${BUTTON}type P = (p: Box) => ReactNode;\nexport declare const Dialog: { Root: P; Trigger: (p: Box & { asChild?: boolean }) => ReactNode; Portal: P; Overlay: P; Content: P; Title: P; Close: P };\nexport declare const Tabs: { Root: (p: Box & { defaultValue?: string }) => ReactNode; List: P; Tab: (p: Box & { value: string }) => ReactNode; Panel: (p: Box & { value: string }) => ReactNode };\n`;
    const p = start(USES, kit);
    const { code } = await p.make("modal");
    expect(code).toContain('import { Dialog, Button } from "some-kit";');
    expect(code).toContain("<Dialog.Trigger asChild><Button>Open modal</Button></Dialog.Trigger><Dialog.Portal><Dialog.Overlay /><Dialog.Content><Dialog.Title>");
    expect((await p.make("tabs")).code).toContain('<Tabs.Tab value="item-1">First tab</Tabs.Tab>');
  });

  it("a modal the page opens and closes itself", async () => {
    const own = "export default function";
    const flat = `${BUTTON}export declare const Dialog: (p: Omit<Box, "onClose"> & { open: boolean; onClose?: () => void }) => ReactNode;\nexport declare const DialogTitle: (p: Box) => ReactNode;\nexport declare const DialogContent: (p: Box) => ReactNode;\n`;
    const one = `${BUTTON}export declare const Modal: (p: { opened: boolean; onClose: () => void; title?: ReactNode; children?: ReactNode }) => ReactNode;\n`;
    const first = (await start(USES, flat).make("modal")).code;
    expect(first).toContain(own);
    expect(first).toContain("<Dialog open={open} onClose={() => setOpen(false)}>");
    expect(first).toContain("<DialogTitle>Modal title</DialogTitle>");
    expect(first).toContain("<Button onClick={() => setOpen(true)}>Open modal</Button>");
    expect((await start(USES, one).make("modal")).code).toContain('<Modal opened={open} onClose={() => setOpen(false)} title="Modal title">');
  });

  it("ones that take a list, and a tooltip that takes its words", async () => {
    const kit = `${BUTTON}type Item = { key: string; label: ReactNode; children: ReactNode };\nexport declare const Tabs: (p: { items: Item[] }) => ReactNode;\nexport declare const Collapse: (p: { items: Item[] }) => ReactNode;\nexport declare const Tooltip: (p: { title: ReactNode; children: ReactElement }) => ReactNode;\n`;
    const p = start(USES, kit);
    expect((await p.make("tabs")).code).toContain('<Tabs items={[{ key: "item-1", label: "First tab"');
    expect((await p.make("accordion")).code).toContain("<Collapse items={[");
    expect((await p.make("tooltip")).code).toContain('<Tooltip title="More about this"><Button>Hover me</Button></Tooltip>');
  });

  it("a single element comes from it as well", async () => {
    const p = start(USES, `${BUTTON}export declare const Input: (p: Box & { placeholder?: string }) => ReactNode;\n`);
    const r = await p.compose.handle({ action: "new-element", element: { kind: "input" } });
    expect(r).toMatchObject({ ok: true, draft: { code: expect.stringContaining('import { Input } from "some-kit";') } });
  });
});

describe("theme colors", () => {
  it("an element with nothing like it to copy takes the theme's colors, not ours", async () => {
    const p = start({ "src/index.css": '@import "tailwindcss";\n@theme {\n  --color-foreground: #111;\n  --color-primary: #06f;\n}\n' });
    const heading = await p.compose.handle({ action: "new-element", element: { kind: "heading", className: "text-xl font-semibold text-slate-900" } });
    expect(heading).toMatchObject({ draft: { code: expect.stringContaining("text-xl font-semibold text-foreground") } });
    const link = await p.compose.handle({ action: "new-element", element: { kind: "link" } });
    expect(link).toMatchObject({ draft: { code: expect.stringContaining("text-primary") } });
  });

  it("also those of a theme that's kept elsewhere, by how the project uses them", async () => {
    const p = start({ "src/A.tsx": page('<p className="text-muted-foreground">Hi</p><div className="border-border text-foreground dark:bg-card">x</div>') });
    const { code } = await p.make("accordion");
    expect(code).toContain("divide-border");
    expect(code).toContain("text-foreground");
    expect(code).toContain("text-muted-foreground");
    expect(code).not.toContain("slate");
  });
});
