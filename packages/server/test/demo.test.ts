import { describe, expect, it } from "vitest";
import { DEMO_MODEL, parsePatch, type ElementContext } from "@point-edit/core";
import { demoPatch, suggestPatch } from "../src/index";

const context = (request: string, classes: string[] = []): ElementContext => ({
  request,
  scope: "instance",
  instanceCount: 1,
  tag: "button",
  chain: ["App", "Welcome"],
  classes,
  styles: {},
  size: { width: 100, height: 40 },
  parentClasses: [],
  tailwind: true,
});

describe("demo answers", () => {
  it("replace the classes that are already there", () => {
    const pill = demoPatch(context("make it a pill", ["rounded-lg", "px-5", "hover:rounded-md"]))!;
    expect(pill.model).toBe(DEMO_MODEL);
    expect(pill.patch.ops).toEqual([
      { op: "removeClass", classes: ["rounded-lg"] },
      { op: "addClass", classes: ["rounded-full"] },
    ]);
    const text = demoPatch(context("make the text bigger", ["text-sm", "font-semibold"]))!;
    expect(text.patch.ops).toEqual([
      { op: "removeClass", classes: ["text-sm"] },
      { op: "addClass", classes: ["text-base"] },
    ]);
    const dark = demoPatch(context("use a dark style", ["bg-white", "text-slate-900", "border", "border-slate-300", "px-4"]))!;
    expect(dark.patch.ops[0]).toEqual({ op: "removeClass", classes: ["bg-white", "text-slate-900", "border-slate-300"] });
  });

  it("produce patches that pass the same validation as the AI's", () => {
    for (const request of ["make it stand out", "make it a pill", "make the text bigger", "use a dark style"]) {
      const demo = demoPatch(context(request, ["rounded", "shadow", "text-lg", "bg-white"]));
      expect(demo, request).not.toBeNull();
      expect(parsePatch(JSON.stringify(demo!.patch)).ok, request).toBe(true);
    }
  });

  it("answer without a key, and other requests explain how to add one", async () => {
    const ok = await suggestPatch(context("make it stand out"), {});
    expect(ok).toMatchObject({ ok: true, model: DEMO_MODEL });
    const missing = await suggestPatch(context("add a noise texture"), {});
    expect(missing.ok).toBe(false);
    expect(!missing.ok && missing.error).toContain('"make it a pill"');
    const off = await suggestPatch(context("make it stand out"), { demo: false });
    expect(off.ok).toBe(false);
  });
});
