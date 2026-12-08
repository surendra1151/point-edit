// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { checkChange } from "../src/patch/applyToCode";
import type { ChangeRecord } from "../src/patch/changes";

const cards = (classes: string[], line = 14) =>
  classes.map((c) => `<article data-pe-id="src/Grid.tsx:${line}:5:ProjectCard" class="${c}">Card</article>`).join("");

function change(over: Partial<ChangeRecord> = {}): ChangeRecord {
  return {
    id: "c1",
    request: "ring",
    patch: { summary: "Ring", note: "", ops: [{ op: "addClass", classes: ["ring-2"] }, { op: "removeClass", classes: ["shadow"] }] },
    target: "ProjectCard (2 of 3)",
    file: "src/Grid.tsx",
    line: 14,
    column: 5,
    peId: "src/Grid.tsx:14:5:ProjectCard",
    own: true,
    instances: 3,
    instanceIndex: 1,
    tag: "article",
    component: "ProjectCard",
    scope: "instance",
    status: "sent",
    applied: { revert() {}, reapply() {}, applied: false },
    missingCss: [],
    model: "test",
    at: 1,
    ...over,
  };
}

describe("checkChange", () => {
  it("passes when only the chosen instance changed", () => {
    document.body.innerHTML = cards(["p-4 shadow", "p-4 ring-2", "p-4 shadow"]);
    expect(checkChange(change())).toEqual({ ok: true, missing: [], extra: [] });
  });

  it("says what's missing", () => {
    document.body.innerHTML = cards(["p-4 shadow", "p-4 shadow", "p-4 shadow"]);
    expect(checkChange(change())).toEqual({ ok: false, missing: ["+ring-2", "−shadow"], extra: [] });
  });

  it("catches an edit to the shared component when only one instance should change", () => {
    document.body.innerHTML = cards(["p-4 ring-2", "p-4 ring-2", "p-4 ring-2"]);
    expect(checkChange(change())).toEqual({ ok: false, missing: [], extra: ["instance 1 of 3", "instance 3 of 3"] });
  });

  it("checks every instance for a component-wide change", () => {
    document.body.innerHTML = cards(["p-4 ring-2", "p-4 shadow", "p-4 ring-2"]);
    const result = checkChange(change({ scope: "component" }));
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(["+ring-2 on instance 2", "−shadow on instance 2"]);
  });

  it("finds the element after an edit moved it to another line", () => {
    document.body.innerHTML =
      `<div data-pe-id="src/Grid.tsx:2:3:Grid"></div>` + cards(["p-4", "p-4 ring-2", "p-4"], 17) + `<article data-pe-id="src/Other.tsx:14:5:ProjectCard" class="ring-2"></article>`;
    expect(checkChange(change())).toEqual({ ok: true, missing: [], extra: [] });
  });

  it("reports when the element is gone", () => {
    document.body.innerHTML = "<p>nothing</p>";
    expect(checkChange(change()).missing[0]).toContain("isn't on the page");
  });

  it("checks text", () => {
    document.body.innerHTML = `<h2 data-pe-id="src/A.tsx:3:5:A">Old</h2>`;
    const text = change({
      peId: "src/A.tsx:3:5:A",
      file: "src/A.tsx",
      line: 3,
      tag: "h2",
      component: "A",
      instances: 1,
      instanceIndex: 0,
      patch: { summary: "t", note: "", ops: [{ op: "setText", text: "New" }] },
    });
    expect(checkChange(text)).toMatchObject({ ok: false, missing: ['text "New"'] });
    document.querySelector("h2")!.textContent = "New";
    expect(checkChange(text).ok).toBe(true);
  });
});
