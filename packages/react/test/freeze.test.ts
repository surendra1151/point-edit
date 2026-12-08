// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelFrame, frame, isFrozen, setFrozen } from "../src/inspect/freeze";
import { canvasDetail, canvasKind } from "../src/inspect/canvas";
import { speakable } from "../src/overlay/voice";

const tick = () => new Promise((r) => setTimeout(r, 40));

describe("Freeze", () => {
  afterEach(() => setFrozen(false));

  it("holds the page's frame callbacks and runs them after unfreezing", async () => {
    const original = window.requestAnimationFrame;
    setFrozen(true);
    expect(isFrozen()).toBe(true);
    const cb = vi.fn();
    window.requestAnimationFrame(cb);
    await tick();
    expect(cb).not.toHaveBeenCalled();
    setFrozen(false);
    expect(window.requestAnimationFrame).toBe(original);
    await tick();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("drops a held callback the page cancels", async () => {
    setFrozen(true);
    const cb = vi.fn();
    const id = window.requestAnimationFrame(cb);
    window.cancelAnimationFrame(id);
    setFrozen(false);
    await tick();
    expect(cb).not.toHaveBeenCalled();
  });

  it("keeps the overlay's own frames running while frozen", async () => {
    setFrozen(true);
    const cb = vi.fn();
    frame(cb);
    await tick();
    expect(cb).toHaveBeenCalled();
    const skipped = vi.fn();
    cancelFrame(frame(skipped));
    await tick();
    expect(skipped).not.toHaveBeenCalled();
  });
});

describe("canvas detection", () => {
  const make = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector("canvas")!;
  };

  it("recognises a three.js canvas without touching its context", () => {
    const el = make(`<canvas data-engine="three.js r170"></canvas>`);
    const spy = vi.spyOn(el, "getContext");
    expect(canvasKind(el)).toBe("three");
    expect(canvasDetail(el)).toContain("3D picking is planned for v0.2");
    expect(spy).not.toHaveBeenCalled();
  });

  it("recognises charts and plain canvases", () => {
    expect(canvasKind(make(`<canvas role="img" aria-label="Sales"></canvas>`))).toBe("chart");
    expect(canvasKind(make(`<div class="revenue-chart"><canvas></canvas></div>`))).toBe("chart");
    expect(canvasKind(make(`<canvas></canvas>`))).toBe("canvas");
  });
});

describe("spoken text", () => {
  it("drops tags and file locations from captions", () => {
    expect(speakable("Text overflows. LayoutBugs <div> · LayoutBugs.tsx:15 is a flex item.")).toBe(
      "Text overflows. LayoutBugs is a flex item.",
    );
  });
});
