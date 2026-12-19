// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PatchOp } from "@point-edit/core";
import { configure } from "../src/config";
import { checkChange, styleIssueOf, writeIssueOf } from "../src/patch/applyToCode";
import type { ChangeRecord } from "../src/patch/changes";

const ops: PatchOp[] = [{ op: "setStyle", property: "font-size", value: "18px" }];
const change = (over: Partial<ChangeRecord> = {}) =>
  ({
    id: "c", peId: "src/H.tsx:3:5:H", file: "src/H.tsx", line: 3, column: 5, own: true, scope: "instance", instances: 1,
    instanceIndex: 0, tag: "h1", component: "H", status: "kept", at: 1, target: "H", patch: { summary: "", note: "", ops }, ...over,
  }) as ChangeRecord;
const page = (size: string) => {
  document.head.innerHTML = `<style>h1 { font-size: ${size} }</style>`;
  document.body.innerHTML = '<h1 data-pe-id="src/H.tsx:3:5:H">Hi</h1>';
  return document.querySelector("h1")!;
};
afterEach(() => {
  vi.unstubAllGlobals();
  configure({});
});

describe("style changes written to code", () => {
  it("are checked by what the page comes to, leaving the element as it was", () => {
    const h1 = page("18px");
    expect(checkChange(change())).toMatchObject({ ok: true });
    expect(h1.hasAttribute("style")).toBe(false);
    page("16px").setAttribute("style", "color: red");
    expect(checkChange(change())).toMatchObject({ ok: false, missing: ["font-size: 18px"] });
    expect(document.querySelector("h1")!.getAttribute("style")).toBe("color: red");
  });

  it("are still refused for one of many", () => {
    expect(writeIssueOf(change())).toBeNull();
    expect(writeIssueOf(change({ instances: 3 }))).toContain("Only one of 3");
  });

  it("say while previewing when the file can't take them", async () => {
    configure({ applyEndpoint: "/apply" });
    const asked: unknown[] = [];
    vi.stubGlobal("fetch", async (_: string, init: { body: string }) => {
      asked.push(JSON.parse(init.body));
      return { json: async () => ({ ok: true, action: "plan", planId: "p", files: [], outcomes: [{ id: "c", ok: false, reason: "Not here." }] }) };
    });
    expect(await styleIssueOf(change())).toBe("Not here.");
    expect(asked).toMatchObject([{ action: "plan", dry: true, edits: [{ ops }] }]);
  });
});
