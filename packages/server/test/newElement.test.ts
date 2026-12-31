import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { draftTitle, type ComposeRequest } from "@point-edit/core";
import { page, project } from "./project.js";

type Ask = Omit<Extract<ComposeRequest, { action: "new-element" }>, "action">;
const start = (files: Record<string, string>) => {
  const p = project(files);
  const make = async (ask: Ask) => {
    const r = await p.compose.handle({ action: "new-element", ...ask });
    if (!r.ok || r.action !== "new-element") throw new Error(r.ok ? r.action : r.error);
    return r.draft;
  };
  return { ...p, make };
};
const files = (root: string) => fs.readdirSync(path.join(root, "src")).sort();
const BUTTON = 'import type { ReactNode } from "react";\n\nexport default function Button({ children }: { children: ReactNode }) {\n  return <button type="button">{children}</button>;\n}\n';

describe("an element as a draft", () => {
  it("is added as the element, with no file of its own, and stays to use again", async () => {
    const p = start({ "src/A.tsx": page("<p>Hi</p>") });
    const draft = await p.make({ element: { kind: "button", className: "px-4" } });
    expect(draft).toMatchObject({ name: "NewButton", element: "button", status: "draft" });
    expect(draftTitle(draft)).toBe("New button");
    expect(files(p.root)).toEqual(["A.tsx"]);
    const place = () => p.compose.handle({ action: "place", source: { draftId: draft.id }, target: p.at("<p>"), position: "after", spacing: "mt-2" });
    const r = await place();
    expect(r).toMatchObject({ ok: true, action: "plan", drafts: [], file: "src/A.tsx" });
    p.write(r);
    p.write(await place());
    expect(p.read().match(/<button type="button" className="px-4 mt-2">New button<\/button>/g)).toHaveLength(2);
    expect(p.read()).not.toContain("NewButton");
    expect(files(p.root)).toEqual(["A.tsx"]);
    expect(await p.compose.handle({ action: "list" })).toMatchObject({ drafts: [{ id: draft.id, element: "button" }] });
  });

  it("each has a name of its own", async () => {
    const p = start({ "src/A.tsx": page("<p>Hi</p>") });
    await p.make({ element: { kind: "input" } });
    expect(draftTitle(await p.make({ element: { kind: "input" } }))).toBe("New field 2");
  });

  it("is made with the project's own component, which comes along where it's added", async () => {
    const p = start({ "src/A.tsx": page("<p>Hi</p>"), "src/ui/Button.tsx": BUTTON, "src/B.tsx": 'import Button from "./ui/Button";\n\nexport default function B() {\n  return <Button>Go</Button>;\n}\n' });
    const draft = await p.make({ element: { kind: "button" } });
    expect(draft.code).toContain("<Button>New button</Button>");
    p.write(await p.compose.handle({ action: "place", source: { draftId: draft.id }, target: p.at("<p>"), position: "after" }));
    expect(p.read()).toContain('import Button from "./ui/Button";');
    expect(p.read()).toContain("<Button>New button</Button>");
    // Not into what it's made with: that would show itself without end.
    const inside = await p.compose.handle({ action: "place", source: { draftId: draft.id }, target: p.at("<button", {}, "src/ui/Button.tsx"), position: "inside-end" });
    expect(inside.ok).toBe(false);
  });

  it("starts from one that's there, without its margins and what it does", async () => {
    const body = '<button type="button" id="save" className="mt-6 rounded px-3" onClick={() => alert(items)}>\n        <span>Save</span>\n      </button>';
    const p = start({ "src/A.tsx": page(body) });
    const draft = await p.make({ element: { kind: "button" }, from: p.at("<button") });
    expect(draft.code).toContain('className="rounded px-3">');
    expect(draft.code).toContain("      <span>Save</span>\n    </button>\n  );");
    expect(draft.code).not.toMatch(/onClick|mt-6|<div/);
    // One that shows what only exists there can't be taken along.
    const q = start({ "src/A.tsx": page("<b>{items}</b>") });
    expect(await q.compose.handle({ action: "new-element", element: { kind: "box" }, from: q.at("<b>") })).toMatchObject({ ok: false, error: expect.stringContaining("items") });
    expect(await q.compose.handle({ action: "list" })).toMatchObject({ drafts: [] });
  });

  it("goes into another draft as the element too", async () => {
    const p = start({ "src/A.tsx": page("<p>Hi</p>") });
    const made = await p.compose.handle({ action: "blank", name: "Plan" });
    if (!made.ok || made.action !== "blank") throw new Error("no draft");
    const draft = await p.make({ element: { kind: "heading" } });
    expect(await p.compose.handle({ action: "place", source: { draftId: draft.id }, target: { draftId: made.draft.id }, position: "inside-end" })).toMatchObject({
      ok: true,
      action: "draft-updated",
      draft: { code: expect.stringContaining("New heading</h2>"), children: [] },
    });
  });

  it("one that got state of its own is placed as a component", async () => {
    const p = start({ "src/A.tsx": page("<p>Hi</p>") });
    const draft = await p.make({ element: { kind: "button" } });
    const code = 'import { useState } from "react";\n\nexport default function NewButton() {\n  const [n, setN] = useState(0);\n  return <button type="button" onClick={() => setN(n + 1)}>{n}</button>;\n}\n';
    expect(await p.compose.setCode(draft.id, code, [])).toBeNull();
    const r = await p.compose.handle({ action: "place", source: { draftId: draft.id }, target: p.at("<p>"), position: "after" });
    expect(r).toMatchObject({ ok: true, drafts: [draft.id] });
    p.write(r);
    expect(p.read()).toContain("<NewButton />");
  });

  it("isn't left behind when the AI can't write it", async () => {
    const p = start({ "src/A.tsx": page("<p>Hi</p>") });
    expect(await p.compose.handle({ action: "new-element", element: { kind: "button" }, request: "a Save button" })).toMatchObject({ ok: false });
    expect(await p.compose.handle({ action: "list" })).toMatchObject({ drafts: [] });
  });
});
