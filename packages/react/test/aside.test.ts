// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { insertionAt, sideOf, type Rect } from "../src/overlay/compose/elements";

/** Which side of a part the pointer is at. Boxes are given as `data-r="left top width height"`. */
const at = (selector: string) => document.querySelector(selector)!;
const rectOf = (el: Element): Rect | null => {
  const r = el.getAttribute("data-r")?.split(" ").map(Number);
  return r ? { left: r[0], top: r[1], width: r[2], height: r[3] } : null;
};
const show = (body: string, style = "") =>
  (document.body.innerHTML = `<div id="root" style="${style}" data-pe-id="a:1:1:A" data-r="0 0 400 400">${body}</div>`);
const el = (tag: string, id: string, r: string, inner = "", more = "") => `<${tag} id="${id}" data-pe-id="a:${id.charCodeAt(0)}:${id.length}:A" data-r="${r}" ${more}>${inner}</${tag}>`;
const drop = (x: number, y: number, top = "button", skip?: Element) => {
  const i = insertionAt(at("#root"), x, y, rectOf, skip, { top, within: [] });
  return i && [i.aside ?? "", i.position, i.anchor.id].join(" ").trim();
};
const STACK = el("button", "a", "0 0 400 40") + el("button", "b", "0 60 400 40");
const ROW = el("button", "a", "0 0 100 40") + el("button", "b", "110 0 100 40");

describe("the side of a part", () => {
  it("in a stack: left and right make a row, above and below don't", () => {
    show(STACK);
    expect(drop(395, 20)).toBe("row after a");
    expect(drop(5, 20)).toBe("row before a");
    expect(drop(200, 4)).toBe("before a");
    expect(drop(200, 36)).toBe("after a");
    // In a corner it stays in the stack.
    expect(drop(395, 38)).toBe("after a");
    const line = insertionAt(at("#root"), 395, 20, rectOf)!.line;
    expect(line).toMatchObject({ left: 400, top: 0, width: 0, height: 40 });
  });
  it("in a row: above and below make a column, left and right don't", () => {
    show(ROW, "display:flex");
    expect(drop(50, 37)).toBe("column after a");
    expect(drop(50, 3)).toBe("column before a");
    expect(drop(96, 20)).toBe("after a");
    expect(drop(112, 20)).toBe("before b");
  });
  it("in the empty space next to a narrow part, at its height, it's beside that", () => {
    show(el("button", "a", "0 0 100 40") + el("button", "b", "150 60 100 40"));
    expect(drop(380, 20)).toBe("row after a");
    expect(drop(380, 80)).toBe("row after b");
    expect(drop(20, 80)).toBe("row before b");
    // Near its top or bottom, and between the two, it stays in the stack.
    expect(drop(380, 38)).toBe("before b");
    expect(drop(380, 50)).toBe("before b");
    show(ROW, "display:flex");
    expect(drop(380, 20)).toBe("after b");
  });
  it("goes by what's seen where text runs right to left", () => {
    show(STACK, "direction:rtl");
    expect(drop(395, 20)).toBe("row before a");
    const i = insertionAt(at("#root"), 395, 20, rectOf)!;
    expect(sideOf(i)).toBe("To the right of");
    expect(i.line.left).toBe(400);
  });
  it("is the whole button, not the icon in it", () => {
    show(el("button", "a", "0 0 400 40", el("span", "i", "390 10 8 20")) + el("p", "b", "0 60 400 40"));
    expect(drop(394, 20)).toBe("row after a");
  });
  it("beside a card at its edge, and in it further in", () => {
    show(el("section", "a", "0 0 400 200", el("p", "t", "40 40 320 20")) + el("p", "b", "0 220 400 40"));
    expect(drop(396, 100)).toBe("row after a");
    expect(drop(200, 3)).toBe("before a");
    expect(drop(370, 100)).toBe("after t");
  });
  it("at an edge several boxes share, the very edge is the outermost one", () => {
    show(el("section", "a", "0 0 400 100", el("div", "c", "0 0 400 100", el("button", "t", "300 0 100 100"))) + el("p", "b", "0 120 400 40"));
    expect(drop(398, 50)).toBe("row after a");
    expect(drop(393, 50)).toBe("row after t");
  });
  it("isn't offered where HTML has no place for it", () => {
    // No container in a list, and no list item in a container.
    show(el("ul", "l", "0 0 400 100", el("li", "a", "0 0 400 50") + el("li", "c", "0 50 400 50")));
    expect(drop(395, 25, "li")).not.toContain("row");
    expect(drop(395, 25, "p")).not.toContain("row");
    show(STACK);
    expect(drop(395, 20, "li")).not.toContain("row");
  });
  it("shows in every item when the code is a list's, but an item stays an item", () => {
    const card = (id: string, y: number) => `<button id="${id}" data-pe-id="a:9:9:A" data-r="0 ${y} 400 40"></button>`;
    show(card("a", 0) + card("b", 60));
    expect(insertionAt(at("#root"), 395, 20, rectOf, undefined, { top: "p", within: [] })).toMatchObject({ aside: "row", copies: 2 });
    expect(drop(395, 20, "button", at("#b"))).not.toContain("row");
  });
  it("isn't offered beside a component that a list may have made", () => {
    show(`<p id="a" data-pe-id="other:1:1:Other" data-r="0 0 400 40"></p>${el("p", "b", "0 60 400 40")}`);
    expect(drop(395, 20)).not.toContain("row");
  });
});
