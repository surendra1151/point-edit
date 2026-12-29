// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropAt } from "../src/overlay/compose/free";
import { blockedIn, boxModel } from "../src/overlay/compose/guides";
import type { Insertion } from "../src/overlay/compose/elements";
import { setLocked } from "../src/overlay/compose/layers";

/** What shows during a drag. Boxes are given as `data-r="left top width height"`. */
const at = (selector: string) => document.querySelector(selector)!;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(...((this.getAttribute("data-r") ?? "0 0 0 0").split(" ").map(Number) as [number, number, number, number]));
  });
});
afterEach(() => vi.restoreAllMocks());
let line = 1;
const el = (tag: string, id: string, r: string, inner = "", style = "") =>
  `<${tag} id="${id}" data-pe-id="src/A.tsx:${++line}:1:A" data-r="${r}" style="${style}">${inner}</${tag}>`;
const rectOf = (e: Element) => e.getBoundingClientRect();
const boxes = (r: DOMRect[]) => r.map((b) => [b.x, b.y, b.width, b.height].join(" "));

describe("the box model", () => {
  const place = (anchor: string, position: Insertion["position"]): Insertion => ({ anchor: at(anchor), position, line: new DOMRect() });

  it("has the container's size and padding, and the neighbour's margin", () => {
    document.body.innerHTML = el("div", "box", "0 0 400 200", el("p", "a", "24 24 352 40", "x", "margin: 0 0 8px") + el("p", "b", "24 72 352 40", "y"), "padding: 24px 24px 12px");
    const m = boxModel(place("#a", "after"))!;
    expect(m.holder).toMatchObject({ w: 400, h: 200, padding: { top: 24, right: 24, bottom: 12, left: 24 } });
    expect(m.holder.pads).toEqual([
      { left: 0, top: 0, width: 400, height: 24, px: 24 },
      { left: 0, top: 188, width: 400, height: 12, px: 12 },
      { left: 0, top: 24, width: 24, height: 164, px: 24 },
      { left: 376, top: 24, width: 24, height: 164, px: 24 },
    ]);
    expect(m.near).toMatchObject({ w: 352, h: 40, margin: { bottom: 8 } });
    expect(m.near!.margins).toEqual([{ left: 24, top: 64, width: 352, height: 8, px: 8 }]);
  });

  it("has the gaps between things in a row that wraps, and none where there is no gap", () => {
    const three = el("i", "a", "0 0 100 40") + el("i", "b", "116 0 100 40") + el("i", "c", "0 56 100 40");
    document.body.innerHTML = el("div", "box", "0 0 216 96", three, "display: flex; row-gap: 16px; column-gap: 16px");
    expect(boxModel(place("#a", "before"))!.holder.gaps).toEqual([
      { left: 100, top: 0, width: 16, height: 40, px: 16 },
      { left: 0, top: 40, width: 216, height: 16, px: 16 },
    ]);
    document.body.innerHTML = el("div", "box", "0 0 216 96", three);
    expect(boxModel(place("#a", "before"))!.holder.gaps).toEqual([]);
  });

  it("of an empty container is only its own", () => {
    document.body.innerHTML = el("div", "box", "0 0 400 200");
    expect(boxModel(place("#box", "inside-end"))!.near).toBeUndefined();
  });
});

describe("places that can't take it", () => {
  const PAGE = () =>
    el(
      "main",
      "root",
      "0 0 400 400",
      el("ul", "list", "0 0 400 100", el("li", "item", "0 0 400 50", el("div", "in", "0 0 200 50", el("b", "word", "0 0 20 20")))) +
        el("section", "own", "0 200 400 100", el("p", "text", "0 200 400 20")),
    );
  const none = new Map<Element, string>();

  it("shades a list for a button, but not a box in one of its items", () => {
    document.body.innerHTML = PAGE();
    const carry = { top: "button", within: [] };
    // The second is a hole in the first.
    expect(boxes(blockedIn(at("#root"), { parts: [], carry }, none))).toEqual(["0 0 400 100", "0 0 200 50"]);
    expect(boxes(blockedIn(at("#root"), { parts: [], carry: { top: "li", within: [] } }, none))).toEqual(["0 0 400 400", "0 0 400 100", "0 0 200 50"]);
  });

  it("shades what's locked, a component for itself, and what the code keeps out", () => {
    document.body.innerHTML = PAGE();
    const carry = { top: "div", within: [] };
    setLocked(at("#own"), true);
    expect(boxes(blockedIn(at("#root"), { parts: [], carry }, none))).toContain("0 200 400 100");
    setLocked(at("#own"), false);
    expect(boxes(blockedIn(at("#root"), { parts: [], carry: { ...carry, own: at("#own") } }, none))).toContain("0 200 400 100");
    expect(boxes(blockedIn(at("#root"), { parts: [], carry }, new Map([[at("#own"), "It uses n"]])))).toContain("0 200 400 100");
    expect(boxes(blockedIn(at("#root"), { parts: [], carry }, none))).not.toContain("0 200 400 100");
  });

  it("marks all of a blocked container, says why, and names no other place", () => {
    document.body.innerHTML = PAGE();
    const drop = dropAt(at("#root"), 200, 250, rectOf, { carry: { top: "button", within: [] }, barred: (h) => (h.id === "own" ? "It uses n, which doesn't exist there" : null) })!;
    expect(drop).toMatchObject({ refused: true, why: "It uses n, which doesn't exist there", line: { left: 0, top: 200, width: 400, height: 100 } });
    expect(drop.gaps).toBeUndefined();
  });

  it("lets an item go elsewhere in its own list", () => {
    const row = (id: string, r: string) => `<div id="${id}" data-pe-id="src/A.tsx:900:1:A" data-r="${r}">x</div>`;
    document.body.innerHTML = el("main", "root", "0 0 400 400", el("div", "list", "0 0 400 90", row("r1", "0 0 400 30") + row("r2", "0 30 400 30") + row("r3", "0 60 400 30")) + el("section", "other", "0 200 400 100", el("p", "t", "0 200 400 20")));
    const why = "It's made from a list";
    const kept = new Map([at("#root"), at("#list"), at("#other")].map((h) => [h, why]));
    const moving = at("#r1");
    const go = (y: number) => dropAt(at("#root"), 200, y, rectOf, { moving, barred: (h) => kept.get(h) })!;
    expect(go(88).refused).toBeUndefined();
    expect(go(250)).toMatchObject({ refused: true, why });
    // All but its list.
    expect(boxes(blockedIn(at("#root"), { parts: [moving] }, kept))).toEqual(["0 0 400 400", "0 0 400 90"]);
  });
});
