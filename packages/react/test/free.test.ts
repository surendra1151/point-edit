// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { dropAt, freeHolder, isPlacedFreely, snap } from "../src/overlay/compose/free";
import type { Rect } from "../src/overlay/compose/elements";

describe("snap", () => {
  it("goes to the nearest step of the spacing scale, within the room there is", () => {
    expect(snap(37)).toBe(36);
    expect(snap(59)).toBe(56);
    expect(snap(300)).toBe(288);
    expect(snap(395)).toBe(400);
    expect(snap(30, 25)).toBe(24);
    expect(snap(5, 0)).toBe(0);
  });
});

describe("dropAt", () => {
  // A 600×400 box with one 560×40 item at the top.
  const RECTS: Record<string, Rect> = {
    root: { left: 0, top: 0, width: 600, height: 400 },
    item: { left: 20, top: 20, width: 560, height: 40 },
  };
  const rectOf = (el: Element) => RECTS[el.id] ?? null;
  const setUp = () => {
    document.body.innerHTML = `
      <section id="root" data-pe-id="src/A.tsx:1:1:A"><div id="item" data-pe-id="src/A.tsx:2:3:A">x</div></section>`;
    const root = document.querySelector<HTMLElement>("#root")!;
    Object.defineProperty(root, "offsetWidth", { value: 600 });
    Object.defineProperty(root, "offsetHeight", { value: 400 });
    return root;
  };
  afterEach(() => void (document.body.innerHTML = ""));
  const size = { w: 100, h: 40 };

  it("joins the layout on or next to an item", () => {
    const drop = dropAt(setUp(), 300, 66, rectOf, { size })!;
    expect(drop.free).toBeUndefined();
    expect(drop.position).toBe("after");
    expect(drop.gaps).toMatchObject({ top: 60, left: 20, right: 20, bottom: 340 });
  });

  it("with Alt goes exactly there, measured from the nearest borders", () => {
    const drop = dropAt(setUp(), 500, 300, rectOf, { size, flip: true })!;
    expect(drop.free).toMatchObject({ classes: "absolute bottom-20 right-12" });
    expect(drop.gaps).toEqual({ top: 280, right: 48, bottom: 80, left: 452 });
    expect(drop.line).toEqual({ left: 452, top: 280, width: 100, height: 40 });
  });

  it("never leaves the container, and joins the layout without Alt", () => {
    const root = setUp();
    expect(dropAt(root, 2, 398, rectOf, { size, flip: true })!.free!.classes).toBe("absolute bottom-0 left-0");
    expect(dropAt(root, 500, 300, rectOf, { size })!.free).toBeUndefined();
    expect(dropAt(root, 300, 66, rectOf, { size, flip: true })!.free).toBeDefined();
  });

  it("gives parts that fill their container a width", () => {
    const root = setUp();
    expect(dropAt(root, 300, 300, rectOf, { flip: true, size: { w: 239, h: 40, fixed: true } })!.free!.classes).toMatch(/ w-60 max-w-full$/);
    expect(dropAt(root, 300, 300, rectOf, { flip: true, size: { w: 900, h: 40, fixed: true } })!.free!.classes).toMatch(/left-0 w-full$/);
  });
});

describe("a component's positioning wrapper", () => {
  it("moves in its place, but a positioned box that holds one thing doesn't", () => {
    document.body.innerHTML = `
      <div class="absolute top-6 w-80 max-w-full" data-pe-id="a:1:1:A"><i id="in" data-pe-id="b:1:1:B"></i></div>
      <div class="absolute top-6 rounded p-4" data-pe-id="a:2:1:A"><i id="box" data-pe-id="a:3:1:A"></i></div>`;
    const inner = document.querySelector("#in")!;
    expect(freeHolder(inner)).toBe(inner.parentElement);
    expect(isPlacedFreely(inner)).toBe(true);
    const held = document.querySelector("#box")!;
    expect(freeHolder(held)).toBe(held);
  });
});
