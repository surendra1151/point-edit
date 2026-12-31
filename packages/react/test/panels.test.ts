// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { LEAST, widthsOf, type Sizes } from "../src/overlay/compose/panels";

const center = (win: number, w: { left: number; right: number }) => win - 48 - w.left - (w.right && w.right + 16);

describe("widthsOf", () => {
  it("is what it was before anything is sized", () => {
    expect(widthsOf({}, 1440, true, "panel")).toMatchObject({ left: 312, right: 360 });
    expect(widthsOf({}, 1440, false, null)).toMatchObject({ left: 56, right: 0 });
    expect(widthsOf({}, 1440, true, "code", 518)).toMatchObject({ right: 518 });
  });

  it("gives one the room of the other two", () => {
    expect(widthsOf({ wide: "left" }, 1440, true, "panel")).toMatchObject({ left: 696, right: LEAST.panel });
    expect(widthsOf({ wide: "right" }, 1440, true, "panel")).toMatchObject({ left: LEAST.left, right: 720 });
    expect(widthsOf({ wide: "center" }, 1440, true, "panel")).toMatchObject({ left: LEAST.left, right: LEAST.panel });
  });

  it("leaves the others be when what's maximized isn't open", () => {
    expect(widthsOf({ wide: "left" }, 1440, false, "panel")).toEqual({ left: 56, right: 360, wide: undefined });
    expect(widthsOf({ wide: "right" }, 1440, true, null)).toEqual({ left: 312, right: 0, wide: undefined });
  });

  it("lets the one sized last keep its width, and never squeezes the page out", () => {
    expect(widthsOf({ left: 600, panel: 600, held: "left" }, 1440, true, "panel")).toMatchObject({ left: 600, right: 416 });
    expect(widthsOf({ left: 600, panel: 600, held: "right" }, 1440, true, "panel")).toMatchObject({ left: 416, right: 600 });
    const all: Sizes[] = [{}, { left: 9000, held: "left" }, { panel: 9000, held: "right" }, { left: 1, panel: 1 }, { wide: "left" }, { wide: "center" }, { wide: "right" }];
    for (const win of [1050, 1280, 1440, 2560])
      for (const sizes of all) expect(center(win, widthsOf(sizes, win, true, "panel")), `${win} ${JSON.stringify(sizes)}`).toBeGreaterThanOrEqual(LEAST.center);
  });
});
