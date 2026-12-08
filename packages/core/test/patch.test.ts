import { describe, expect, it } from "vitest";
import { PATCH_JSON_SCHEMA, STYLE_PROPERTIES, parsePatch } from "../src/index";

const valid = {
  summary: "Bigger shadow",
  note: "",
  ops: [
    { op: "removeClass", classes: ["shadow-sm"] },
    { op: "addClass", classes: ["shadow-xl", "ring-2", "p-[3px]", "md:hover:bg-amber-400/20"] },
    { op: "setStyle", property: "color", value: "oklch(0.7 0.1 80)" },
    { op: "setText", text: "Ship it" },
  ],
};

describe("parsePatch", () => {
  it("accepts a valid patch, as an object or a JSON string", () => {
    expect(parsePatch(valid)).toEqual({ ok: true, patch: valid });
    expect(parsePatch(JSON.stringify(valid))).toEqual({ ok: true, patch: valid });
  });

  it("refuses text that isn't JSON", () => {
    expect(parsePatch("Sure! Here is your patch:")).toEqual({ ok: false, error: "The model did not return valid JSON." });
  });

  it.each([
    ["url()", "url(https://evil.test/x.png)"],
    ["expression()", "expression(alert(1))"],
    ["javascript:", "javascript:alert(1)"],
    ["@import", "@import 'x'"],
    ["a declaration break", "red; position: fixed"],
    ["a rule break", "red } body { display: none"],
    ["markup", "<script>"],
  ])("refuses CSS values with %s", (_name, value) => {
    const result = parsePatch({ ...valid, ops: [{ op: "setStyle", property: "color", value }] });
    expect(result.ok).toBe(false);
  });

  it("refuses properties outside the whitelist", () => {
    for (const property of ["position", "z-index", "content", "background"]) {
      expect(STYLE_PROPERTIES).not.toContain(property);
      expect(parsePatch({ ...valid, ops: [{ op: "setStyle", property, value: "x" }] }).ok).toBe(false);
    }
  });

  it("refuses class tokens with spaces, quotes or markup", () => {
    for (const cls of ["p-2 p-4", 'a"b', "<b>", "", "a`b"]) {
      expect(parsePatch({ ...valid, ops: [{ op: "addClass", classes: [cls] }] }).ok).toBe(false);
    }
  });

  it("refuses unknown ops, extra-long patches and missing fields", () => {
    expect(parsePatch({ ...valid, ops: [{ op: "setHTML", html: "<b>x</b>" }] }).ok).toBe(false);
    expect(parsePatch({ ...valid, ops: Array(13).fill(valid.ops[0]) }).ok).toBe(false);
    expect(parsePatch({ summary: "x", ops: [] }).ok).toBe(false);
  });

  it("says where a patch is invalid", () => {
    const result = parsePatch({ ...valid, ops: [{ op: "setStyle", property: "color", value: "url(x)" }] });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("ops.0") });
  });
});

describe("PATCH_JSON_SCHEMA", () => {
  it("lists the same style properties as the validator", () => {
    const setStyle = PATCH_JSON_SCHEMA.properties.ops.items.anyOf[1];
    expect(setStyle.properties.property.enum).toEqual([...STYLE_PROPERTIES]);
  });

  it("is in strict form: every property required, no extra keys", () => {
    const check = (node: Record<string, unknown>) => {
      if (node.type === "object") {
        expect(node.additionalProperties).toBe(false);
        expect([...(node.required as string[])].sort()).toEqual(Object.keys(node.properties as object).sort());
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === "object") check(value as Record<string, unknown>);
      }
    };
    check(PATCH_JSON_SCHEMA as unknown as Record<string, unknown>);
  });
});
