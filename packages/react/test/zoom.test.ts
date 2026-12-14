// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { fitView, keepInFrame, wheelFactor, zoomAt } from "../src/overlay/zoom";

const frame = { width: 800, height: 600 };

describe("preview zoom", () => {
  it("fits everything, centred, without enlarging", () => {
    expect(fitView({ width: 200, height: 100 }, frame, 20)).toEqual({ scale: 1, x: 300, y: 250 });
    expect(fitView({ width: 1520, height: 100 }, frame, 20)).toEqual({ scale: 0.5, x: 20, y: 275 });
    expect(fitView({ width: 200, height: 1120 }, frame, 20, true)).toEqual({ scale: 0.5, x: 350, y: 20 });
  });

  it("keeps the point under the pointer still", () => {
    const next = zoomAt({ scale: 1, x: 100, y: 50 }, 2, 300, 250, 1);
    expect(next).toEqual({ scale: 2, x: -100, y: -150 });
    expect((300 - next.x) / next.scale).toBe(200);
  });

  it("stops at its limits, but can always go back to fitted", () => {
    expect(zoomAt({ scale: 6, x: 0, y: 0 }, 4, 0, 0, 1).scale).toBe(8);
    expect(zoomAt({ scale: 0.2, x: 0, y: 0 }, 0.1, 0, 0, 1).scale).toBe(0.1);
    expect(zoomAt({ scale: 0.2, x: 0, y: 0 }, 0.1, 0, 0, 0.04).scale).toBe(0.04);
  });

  it("never loses the content off an edge", () => {
    const content = { width: 400, height: 300 };
    expect(keepInFrame({ scale: 1, x: -5000, y: 5000 }, content, frame)).toEqual({ scale: 1, x: -352, y: 552 });
    expect(keepInFrame({ scale: 1, x: 10, y: 10 }, content, frame)).toEqual({ scale: 1, x: 10, y: 10 });
  });

  it("zooms in on scrolling up, the same there and back", () => {
    const up = wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false });
    const down = wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false });
    expect(up).toBeGreaterThan(1.15);
    expect(up * down).toBeCloseTo(1);
    expect(wheelFactor({ deltaY: -5, deltaMode: 0, ctrlKey: true })).toBeCloseTo(1.05, 2);
  });
});
