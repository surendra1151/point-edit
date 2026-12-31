// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { gapNear } from "../src/overlay/compose/AddHere";
import { addable } from "../src/overlay/compose/AddMenu";
import { savedSide, SIDE_KEY } from "../src/overlay/compose/LeftPanel";
import type { PaletteItem } from "../src/overlay/compose/Palette";

type Drop = NonNullable<Parameters<typeof gapNear>[0]>;
const between = (line: Partial<Drop["line"]>, more: Partial<Drop> = {}) =>
  ({ anchor: document.body, scope: document.body, position: "after", line: { left: 100, top: 50, width: 0, height: 0, ...line }, ...more }) as Drop;

describe("+ between two parts", () => {
  it("shows near the line, on it, and not past its ends", () => {
    expect(gapNear(between({ height: 60 }), 104, 80)).toMatchObject({ x: 100, y: 80 });
    expect(gapNear(between({ width: 200 }), 101, 47)).toMatchObject({ x: 111, y: 50 });
    // Shorter than the button: in the middle of it.
    expect(gapNear(between({ height: 14 }), 100, 50)).toMatchObject({ x: 100, y: 57 });
  });
  it("doesn't show further away, or where nothing can go", () => {
    expect(gapNear(between({ height: 60 }), 112, 80)).toBeNull();
    expect(gapNear(between({ height: 60 }, { refused: true }), 100, 80)).toBeNull();
    // A whole box, not a line between two.
    expect(gapNear(between({ width: 200, height: 60 }), 100, 80)).toBeNull();
    expect(gapNear(null, 0, 0)).toBeNull();
  });
});

describe("the list for @", () => {
  const items: PaletteItem[] = [{ kind: "heading" }, { kind: "button" }, { kind: "badge" }, { key: "a", label: "IconButton", draft: false }];
  const names = (query: string) => addable(items, query).map((i) => ("kind" in i ? i.kind : i.label));
  it("has everything until something is typed", () => expect(names("")).toHaveLength(4));
  it("puts what starts with the words first", () => {
    expect(names("butt")).toEqual(["button", "IconButton"]);
    expect(names("zzz")).toEqual([]);
  });
});

describe("the left side", () => {
  beforeEach(() => localStorage.clear());
  it("comes back as it was, folded too, and never on a panel this person can't use", () => {
    localStorage.setItem(SIDE_KEY, "layers");
    expect(savedSide(() => true)).toBe("layers");
    expect(savedSide((s) => s !== "layers")).toBeNull();
    localStorage.setItem(SIDE_KEY, "");
    expect(savedSide(() => true)).toBeNull();
    localStorage.setItem(SIDE_KEY, "nonsense");
    expect(savedSide(() => true)).toBeNull();
  });
});
