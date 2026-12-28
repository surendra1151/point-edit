import { expect, test } from "vitest";
import { widthsIn } from "../src/inspect/breakpoints";

test("the widths where a layout changes are read from every way of writing them", () => {
  expect(widthsIn("(min-width: 768px)")).toEqual([768]);
  expect(widthsIn("screen and (max-width: 767px)")).toEqual([768]);
  // How libraries write "just under".
  expect(widthsIn("(max-width: 767.98px)")).toEqual([768]);
  expect(widthsIn("(min-width: 48rem)")).toEqual([768]);
  expect(widthsIn("(width >= 40rem)")).toEqual([640]);
  expect(widthsIn("(width < 64rem)")).toEqual([1024]);
  expect(widthsIn("(width > 600px)")).toEqual([601]);
  expect(widthsIn("(640px <= width < 1024px)")).toEqual([1024, 640]);
  expect(widthsIn("(min-width: 640px) and (max-width: 1023px)")).toEqual([640, 1024]);
});

test("other conditions and widths nobody has don't count", () => {
  expect(widthsIn("print")).toEqual([]);
  expect(widthsIn("(prefers-color-scheme: dark)")).toEqual([]);
  expect(widthsIn("(min-height: 700px)")).toEqual([]);
  expect(widthsIn("(min-width: 0px)")).toEqual([]);
  expect(widthsIn("(min-device-width: 700px)")).toEqual([]);
});
