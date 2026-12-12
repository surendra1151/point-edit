// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { hitTest } from "../src/inspect/markers";

describe("hitTest", () => {
  it("picks the smallest box under the point", () => {
    const outer = document.createElement("div");
    const inner = document.createElement("span");
    const boxes = [
      { el: outer, box: { x: 0, y: 0, w: 200, h: 100 } },
      { el: inner, box: { x: 10, y: 10, w: 50, h: 20 } },
    ];
    expect(hitTest(boxes, 20, 15)).toBe(inner);
    expect(hitTest(boxes, 150, 80)).toBe(outer);
    expect(hitTest(boxes, 300, 80)).toBeNull();
  });
});
