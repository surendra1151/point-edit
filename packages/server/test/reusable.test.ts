import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { draftTitle, type Draft } from "@point-edit/core";
import { page, project } from "./project.js";

const start = async (files: Record<string, string>, element: Record<string, unknown> = { kind: "button", className: "rounded px-4" }, code?: string) => {
  const p = project(files);
  const r = await p.compose.handle({ action: "new-element", element: element as never });
  if (!r.ok || r.action !== "new-element") throw new Error(r.ok ? r.action : r.error);
  if (code) expect(await p.compose.setCode(r.draft.id, code, [])).toBeNull();
  const draftId = r.draft.id;
  return {
    ...p,
    draftId,
    place: async (find: string, file?: string, spacing?: string) => p.write(await p.compose.handle({ action: "place", source: { draftId }, target: p.at(find, {}, file), position: "after", spacing })),
    save: (name = "SaveButton", everywhere = true) => p.compose.handle({ action: "reusable", draftId, name, everywhere }),
    copies: async () => {
      const c = await p.compose.handle({ action: "copies", draftId });
      return c.ok && c.action === "copies" ? c.files : c;
    },
    now: async (): Promise<Draft> => {
      const l = await p.compose.handle({ action: "list" });
      if (!l.ok || l.action !== "list") throw new Error("no list");
      return l.drafts[0];
    },
  };
};
const COMPONENT = "src/SaveButton.tsx";

it("is called by its words", () => {
  const title = (name: string) => draftTitle({ name: "NewButton", element: "button", saved: { name } as Draft["saved"] });
  expect(["GetADemoButton", "SaveButton2", "FAQLink"].map(title)).toEqual(["Get a demo button", "Save button 2", "Faq link"]);
});

describe("an element saved as reusable", () => {
  it("gets a file of its own, and is added as that component from then on", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") });
    const r = await p.save();
    expect(r).toMatchObject({ ok: true, action: "plan", drafts: [], file: COMPONENT });
    // Nothing changes until it's written.
    expect((await p.now()).saved).toBeUndefined();
    p.write(r);
    expect(p.read(COMPONENT)).toBe(
      'import type { ComponentProps } from "react";\n\nexport default function SaveButton({ className = "", children = "New button", ...props }: ComponentProps<"button">) {\n  return (\n    <button type="button" className={`rounded px-4 ${className}`} {...props}>{children}</button>\n  );\n}\n',
    );
    const draft = await p.now();
    expect(draft).toMatchObject({ element: "button", saved: { name: "SaveButton", file: COMPONENT } });
    expect(draftTitle(draft)).toBe("Save button");
    expect(draft.checks.filter((c) => c.status === "fail")).toEqual([]);
    await p.place("<p>", undefined, "mt-2");
    expect(p.read()).toContain('<SaveButton className="mt-2">New button</SaveButton>');
    expect(p.read()).toContain('import SaveButton from "./SaveButton";');
    expect(await p.save("Other")).toMatchObject({ ok: false, error: expect.stringContaining("already") });
  });

  it("takes the place of what was added before, which keeps its words, margins and what it does", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>"), "src/B.tsx": 'export default function B() {\n  return (\n    <main>\n      <i>B</i>\n    </main>\n  );\n}\n' });
    await p.place("<p>", undefined, "mt-2");
    await p.place("<i>", "src/B.tsx");
    const own = '<button type="submit" className="px-4 rounded mt-6" onClick={() => alert(items)} key="x">Send it</button>';
    const other = '<button type="button" className="rounded px-6">Bigger</button>';
    fs.writeFileSync(path.join(p.root, "src/A.tsx"), p.read().replace("<p>Hi</p>", `<p>Hi</p>\n      ${own}\n      ${other}`));
    expect(await p.copies()).toEqual([{ file: "src/A.tsx", count: 2 }, { file: "src/B.tsx", count: 1 }]);
    const r = await p.save();
    expect(r).toMatchObject({ ok: true, summary: expect.stringContaining("3 places") });
    p.write(r);
    expect(p.read()).toContain('<SaveButton className="mt-2">New button</SaveButton>');
    expect(p.read()).toContain('<SaveButton type="submit" onClick={() => alert(items)} key="x" className="mt-6">Send it</SaveButton>');
    // One that looks different by now is its own.
    expect(p.read()).toContain(other);
    expect(p.read("src/B.tsx")).toContain("<SaveButton>New button</SaveButton>");
    expect(p.read("src/B.tsx")).toContain('import SaveButton from "./SaveButton";');
  });

  it("is the same look where a place made it keep its own height", async () => {
    const p = await start({ "src/A.tsx": page('<div><p>Hi</p><button type="button" className="rounded px-4 self-start">Go</button></div>') });
    expect(await p.copies()).toEqual([{ file: "src/A.tsx", count: 1 }]);
    p.write(await p.save());
    expect(p.read(COMPONENT)).not.toContain("self-start");
    expect(p.read("src/A.tsx")).toMatch(/<SaveButton[^>]*self-start[^>]*>Go<\/SaveButton>/);
  });

  it("leaves them alone when asked to", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") });
    await p.place("<p>");
    const before = p.read();
    p.write(await p.save("SaveButton", false));
    expect(p.read()).toBe(before);
  });

  it("is a draft of its own again when that's taken back, and reusable when it's put back", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") });
    const before = await p.now();
    p.write(await p.save());
    const written = p.read(COMPONENT);
    expect((await p.now()).saved).toBeDefined();
    fs.rmSync(path.join(p.root, COMPONENT));
    const back = await p.now();
    expect(back).toMatchObject({ name: before.name, file: before.file, code: before.code });
    expect(back.saved).toBeUndefined();
    fs.writeFileSync(path.join(p.root, COMPONENT), written);
    expect((await p.now()).saved).toBeDefined();
  });

  it("without words has none to give", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") }, { kind: "input", className: "border" });
    await p.place("<p>");
    p.write(await p.save("SearchField"));
    expect(p.read("src/SearchField.tsx")).toContain("{...props} />");
    expect(p.read()).toContain("<SearchField />");
  });

  it("says that what's in it is the same everywhere", async () => {
    const code = 'export default function NewButton() {\n  return (\n    <button type="button" className="flex">\n      <svg aria-hidden="true" /> Save\n    </button>\n  );\n}\n';
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") }, undefined, code);
    await p.place("<p>");
    const r = await p.save();
    expect(r).toMatchObject({ ok: true, note: expect.stringContaining("same everywhere") });
    p.write(r);
    expect(p.read(COMPONENT)).toContain("<svg");
    expect(p.read()).toContain("<SaveButton />");
  });

  it("with state is saved as it is", async () => {
    const code = 'import { useState } from "react";\n\nexport default function NewButton() {\n  const [n, setN] = useState(0);\n  return <button type="button" onClick={() => setN(n + 1)}>{n}</button>;\n}\n';
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") }, undefined, code);
    p.write(await p.save("Counter"));
    expect(p.read("src/Counter.tsx")).toBe(code.replace("NewButton", "Counter"));
    await p.place("<p>");
    expect(p.read()).toContain("<Counter />");
  });

  const BUTTON = 'import type { ReactNode } from "react";\n\nexport default function Button({ children, tone }: { children: ReactNode; tone?: "red" }) {\n  return <button type="button" className={tone}>{children}</button>;\n}\n';
  const USER = 'import Button from "./ui/Button";\n\nexport default function B() {\n  return <Button>Go</Button>;\n}\n';
  it("isn't needed for the project's own component as it is, only for one that's set up", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>"), "src/ui/Button.tsx": BUTTON, "src/B.tsx": USER }, { kind: "button" });
    expect(await p.copies()).toEqual([]);
    expect(await p.save()).toMatchObject({ ok: false, error: expect.stringContaining("your own Button") });
    const draft = await p.now();
    await p.compose.setCode(draft.id, draft.code.replace("<Button>", '<Button tone="red">'), []);
    await p.place("<p>");
    p.write(await p.save("DangerButton"));
    expect(p.read("src/DangerButton.tsx")).toContain('<Button tone="red" {...props}>{children}</Button>');
    expect(p.read()).toContain("<DangerButton>New button</DangerButton>");
    expect(p.read("src/B.tsx")).toBe(USER);
  });

  it("needs a name nothing else has", async () => {
    const p = await start({ "src/A.tsx": page("<p>Hi</p>") });
    expect(await p.save("save button")).toMatchObject({ ok: false });
    expect(await p.save("A")).toMatchObject({ ok: false });
    expect(await p.save("NewButton")).toMatchObject({ ok: true });
  });
});
