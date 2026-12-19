// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { classesOf } from "../src/overlay/compose/elements";

afterEach(() => void (window.__POINT_EDIT__ = undefined));

it("starts new elements with our Tailwind classes only where they mean something", () => {
  expect(classesOf({ kind: "heading" })).toContain("text-xl");
  window.__POINT_EDIT__ = { tailwind: false };
  expect(classesOf({ kind: "heading" })).toEqual([]);
  expect(classesOf({ kind: "button", className: "btn btn-primary" })).toEqual(["btn", "btn-primary"]);
});
