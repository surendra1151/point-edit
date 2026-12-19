// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import type { DesignStyle } from "@point-edit/core";
import { swapsFor } from "../src/overlay/design/StyleForms";

afterEach(() => void (window.__POINT_EDIT__ = undefined));

it("only offers values with a name, so never one written out in the code", () => {
  const corner = (name: string, from: DesignStyle["from"]) => ({ kind: "radius", name, value: "4px", from, count: 1, uses: [] }) as DesignStyle;
  // Its nearest match is another written-out value.
  const odd = { ...corner("[5px]", "code"), like: "[4px]" };
  const styles = [odd, corner("[4px]", "code"), corner("card", "app"), corner("lg", "tailwind")];
  expect(swapsFor(styles, odd).map((s) => s.name)).toEqual(["card", "lg"]);
  window.__POINT_EDIT__ = { tailwind: false };
  expect(swapsFor(styles, odd)).toEqual([]);
});
