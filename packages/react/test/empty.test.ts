// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { apart, dropAt, type DropSize } from "../src/overlay/compose/free";
import type { Rect } from "../src/overlay/compose/elements";

/** Drops in a container's empty space. Boxes are given as `data-r="left top width height"`. */
const at = (selector: string) => document.querySelector(selector)!;
const rectOf = (el: Element): Rect | null => {
  const r = el.getAttribute("data-r")?.split(" ").map(Number);
  return r ? { left: r[0], top: r[1], width: r[2], height: r[3] } : null;
};
let line = 0;
const el = (tag: string, id: string, r: string, inner = "", style = "") => {
  const [, , w, h] = r.split(" ");
  return `<${tag} id="${id}" data-pe-id="A.tsx:${++line}:1:A" data-r="${r}" data-w="${w}" data-h="${h}" style="${style}">${inner}</${tag}>`;
};
const show = (style: string, kids: string, r = "0 0 400 600") => {
  document.body.innerHTML = el("div", "root", r, kids, style);
  for (const e of document.querySelectorAll<HTMLElement>("[data-r]")) {
    Object.defineProperty(e, "offsetWidth", { value: Number(e.dataset.w), configurable: true });
    Object.defineProperty(e, "offsetHeight", { value: Number(e.dataset.h), configurable: true });
  }
};
const TWO = el("p", "a", "0 0 400 40", "x") + el("p", "b", "0 60 400 40", "y");
const BUTTON: DropSize = { w: 100, h: 40 };
const screens = { names: { sm: 640, md: 768, lg: 1024 } };
const drop = (x: number, y: number, size = BUTTON, more = {}) => dropAt(at("#root"), x, y, rectOf, { size, carry: { top: "button", within: [] }, screens, ...more })!;

describe("a drop in empty space", () => {
  it("has the distance from the last part, and the nearest side", () => {
    show("display: block", TWO);
    expect(drop(60, 160)).toMatchObject({ position: "after", loose: { classes: "mt-10", px: 40, at: "left" }, line: { left: 0, top: 140, width: 100, height: 40 } });
    expect(drop(200, 320).loose).toMatchObject({ px: 200, at: "center" });
    expect(drop(200, 320).loose!.classes).toMatch(/mx-auto w-fit$/);
    expect(drop(380, 160).loose!.classes).toBe("mt-10 ml-auto w-fit");
    expect(drop(200, 320).anchor.id).toBe("b");
  });

  it("only follows the last part when that's close, and never makes its container grow", () => {
    show("display: block", TWO);
    expect(drop(60, 115).loose).toBeUndefined();
    // At the very bottom it ends where the container does.
    const low = drop(60, 588);
    expect(low.line.top + 40).toBeLessThanOrEqual(600);
    show("display: block", TWO, "0 0 400 150");
    expect(drop(60, 140).loose).toBeUndefined();
  });

  it("counts the gap of a flex column, and uses its sides", () => {
    show("display: flex; flex-direction: column; row-gap: 20px", TWO);
    expect(drop(380, 200).loose).toMatchObject({ classes: "mt-6 md:mt-14 self-end", at: "right" });
  });

  it("stays as far from the nearer side as it's let go", () => {
    show("display: block", TWO);
    expect(drop(130, 160)).toMatchObject({ line: { left: 80 }, loose: { classes: "mt-10 md:ml-20 w-fit", at: "exact", inset: { side: "left", px: 80 } } });
    expect(drop(90, 160).loose!.classes).toBe("mt-10 ml-10 w-fit");
    expect(drop(290, 160)).toMatchObject({ line: { left: 244 }, loose: { classes: "mt-10 ml-auto md:mr-14 w-fit", inset: { side: "right", px: 56 } } });
    show("display: flex; flex-direction: column", TWO);
    expect(drop(130, 160).loose!.classes).toBe("mt-10 self-start md:ml-20");
    show("display: block; direction: rtl", TWO);
    expect(drop(130, 160).loose!.classes).toBe("mt-10 mr-auto md:ml-20 w-fit");
    expect(drop(270, 160).loose!.classes).toMatch(/^mt-10 md:mr-\S+ w-fit$/);
  });

  it("lines up with the edges of other parts, and says so", () => {
    show("display: block", TWO + el("div", "c", "0 110 400 40", el("a", "d", "137 110 60 40")));
    expect(drop(190, 260)).toMatchObject({ line: { left: 137 }, loose: { at: "exact", inset: { side: "left", px: 137, line: 137 } } });
  });

  it("close under the last part, it goes to the side it's let go at", () => {
    show("display: block", TWO);
    expect(drop(130, 115).loose).toMatchObject({ px: 8, inset: { side: "left", px: 80 } });
    expect(drop(130, 102).loose).toBeUndefined();
  });

  it("in a row it stays as far from the last one as it's let go, or at the far side", () => {
    show("display: flex; column-gap: 10px", el("b", "a", "0 0 100 40"), "0 0 600 40");
    const at = (x: number) => drop(x, 20);
    expect(at(170)?.loose).toBeUndefined();
    expect(at(330)).toMatchObject({ position: "after", line: { left: 278 }, loose: { classes: "md:ml-[168px] w-fit", inset: { side: "left", px: 168 } } });
    expect(at(560)).toMatchObject({ line: { left: 500 }, loose: { classes: "ml-auto", at: "right" } });
  });

  it("gives the last part another distance when it's nudged up or down", () => {
    show("display: block", TWO + el("button", "c", "0 220 100 40"));
    const from = { x: 50, y: 230 };
    for (const [y, px] of [[210, 104], [250, 144]] as const) {
      const at = drop(50, y, BUTTON, { moving: document.querySelector("#c")!, from });
      expect(at.anchor.id).toBe("b");
      expect(at).toMatchObject({ position: "after", loose: { px } });
    }
    // One in the middle isn't in the space at the end.
    show("display: block", el("p", "a", "0 0 400 40") + el("button", "c", "0 140 100 40") + el("p", "b", "0 300 400 40"));
    expect(drop(50, 130, BUTTON, { moving: document.querySelector("#c")!, from: { x: 50, y: 150 } })?.loose).toBeUndefined();
  });

  it("isn't for grids, centered columns, exact places or several parts", () => {
    for (const style of ["display: grid", "display: flex; flex-direction: column; justify-content: center", "display: flex; flex-direction: column-reverse"]) {
      show(style, TWO);
      expect(drop(60, 300).loose, style).toBeUndefined();
    }
    show("display: block", TWO);
    const exact = drop(60, 300, BUTTON, { flip: true });
    expect(exact.free!.classes).toContain("absolute");
    expect(exact.loose).toBeUndefined();
    expect(drop(60, 300, BUTTON, { along: [at("#a"), at("#b")] })?.loose).toBeUndefined();
  });

  it("is for an empty box only when a distance wouldn't move the box itself", () => {
    show("display: block", "");
    expect(drop(60, 300).loose).toBeUndefined();
    show("display: block; padding-top: 16px", "");
    expect(drop(60, 300)).toMatchObject({ position: "inside-end", loose: { px: 264 } });
  });

  it("a large distance is only for large screens", () => {
    expect(apart(40, screens, 1200)).toBe("mt-10");
    expect(apart(160, screens, 1200)).toBe("mt-6 md:mt-40");
    // Looked at on a phone, it's for every size.
    expect(apart(160, screens, 390)).toBe("mt-40");
    expect(apart(400, { names: { tablet: 700 } }, 1200)).toBe("mt-6 tablet:mt-[400px]");
    expect(apart(160, { names: {}, why: "No Tailwind" }, 1200)).toBe("mt-40");
  });
});
