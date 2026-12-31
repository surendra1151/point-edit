// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { buildComponentTree } from "../src/inspect/pageMap";
import { respace } from "@point-edit/core";
import { insertionAt, spacingAt, usagesOf, type Rect } from "../src/overlay/compose/elements";

const at = (selector: string) => document.querySelector(selector)!;

describe("a component with several outer elements", () => {
  it("is one card, not one per element", () => {
    document.body.innerHTML = `
      <div data-pe-id="src/App.tsx:1:1:App">
        <aside data-pe-id="src/Sidebar.tsx:3:5:Sidebar"><nav data-pe-id="src/Sidebar.tsx:4:7:Sidebar"></nav></aside>
        <p data-pe-id="src/Sidebar.tsx:9:5:Sidebar">Note</p>
      </div>`;
    const [app] = buildComponentTree(document.body);
    expect(app.children.map((c) => c.label)).toEqual(["Sidebar"]);
    expect(app.children[0].elements).toHaveLength(1);
  });
});

describe("usagesOf", () => {
  it("says which file uses the component, nearest first, and which copy this is", () => {
    document.body.innerHTML = `
      <div data-pe-id="src/App.tsx:1:1:App">
        <section data-pe-id="src/Grid.tsx:2:3:Grid">
          <article data-pe-id="src/Card.tsx:2:3:Card"><h3 data-pe-id="src/Card.tsx:3:5:Card">A</h3></article>
          <article id="second" data-pe-id="src/Card.tsx:2:3:Card"></article>
        </section>
      </div>`;
    expect(usagesOf(at("#second"))).toEqual([
      { file: "src/Grid.tsx", nth: 1, within: { line: 2, column: 3 } },
      { file: "src/App.tsx", nth: 1, within: { line: 1, column: 1 } },
    ]);
    // An element inside the component isn't its outer element: it's edited where it is.
    expect(usagesOf(at("h3"))).toBeUndefined();
  });
});

describe("spacing for a moved element", () => {
  it("drops margins where the container spaces its children, and otherwise follows the neighbours", () => {
    document.body.innerHTML = `
      <div data-pe-id="a:1:1:A" class="space-y-4"><p id="spaced" data-pe-id="a:2:1:A"></p></div>
      <div data-pe-id="a:3:1:A"><p id="one" class="mt-3" data-pe-id="a:4:1:A"></p><p class="mt-3" data-pe-id="a:5:1:A"></p></div>`;
    expect(spacingAt(at("#spaced"), "after")).toBe("");
    expect(spacingAt(at("#one"), "after")).toBe("mt-3");
    expect(respace("mb-8 font-bold", "mt-3")).toBe("font-bold mt-3");
  });
});

/** Boxes are given as `data-r="left top width height"`: happy-dom lays nothing out. */
const rectOf = (el: Element): Rect | null => {
  const r = el.getAttribute("data-r")?.split(" ").map(Number);
  return r ? { left: r[0], top: r[1], width: r[2], height: r[3] } : null;
};
describe("where a drop may go", () => {
  const list = (item: string) => `
    <div id="root" data-pe-id="a:1:1:A" data-r="0 0 400 400">
      <h2 id="title" data-pe-id="a:2:1:A" data-r="0 0 400 40">Title</h2>
      <ul id="list" data-pe-id="a:3:1:A" data-r="0 50 400 150">
        ${[0, 1, 2].map((i) => `<li id="i${i}" data-pe-id="${item}" data-r="0 ${50 + i * 50} 400 50">x</li>`).join("")}
      </ul>
    </div>`;

  it("stays where the pointer is and says why where HTML doesn't allow it", () => {
    document.body.innerHTML = list("a:4:1:A");
    const p = { top: "p", within: [] };
    for (const y of [60, 100, 190]) {
      const drop = insertionAt(at("#root"), 200, y, rectOf, undefined, p)!;
      expect(drop).toMatchObject({ refused: true, why: "A list holds only list items" });
      expect(drop.anchor.id).toMatch(/^i/);
    }
    // At its very edge it's beside the list, where a paragraph is fine.
    const above = insertionAt(at("#root"), 200, 52, rectOf, undefined, p)!;
    expect(above.anchor).toBe(at("#list"));
    expect(above.refused).toBeUndefined();
  });

  it("says so when it can't go anywhere there", () => {
    document.body.innerHTML = '<ul id="root" data-pe-id="a:1:1:A" data-r="0 0 400 100"><li data-pe-id="a:2:1:A" data-r="0 0 400 50">x</li></ul>';
    expect(insertionAt(at("#root"), 200, 45, rectOf, undefined, { top: "p", within: [] })).toMatchObject({ refused: true, why: expect.stringContaining("list items") });
  });

  it("before the first and after the last of a list's items it's outside the list; between them it's in all", () => {
    document.body.innerHTML = list("a:4:1:A");
    const li = { top: "li", within: [] };
    const first = insertionAt(at("#root"), 200, 55, rectOf, undefined, li)!;
    expect(first).toMatchObject({ anchor: at("#i0"), position: "before", outside: true, copies: 1 });
    expect(insertionAt(at("#root"), 200, 195, rectOf, undefined, li)).toMatchObject({ position: "after", outside: true, copies: 1 });
    const between = insertionAt(at("#root"), 200, 95, rectOf, undefined, li)!;
    expect(between.outside).toBeUndefined();
    expect(between.copies).toBe(3);
  });

  it("between a list's components it snaps to the list's nearer end", () => {
    document.body.innerHTML = list("b:4:1:Row");
    const drop = insertionAt(at("#root"), 200, 145, rectOf, undefined, { top: "li", within: [] })!;
    expect(drop).toMatchObject({ outside: true, copies: 1, why: expect.stringContaining("before or after all") });
    expect(drop.anchor).toBe(at("#i2"));
  });

  const row = (style: string, boxes: string[]) =>
    `<div id="root" style="${style}" data-pe-id="a:1:1:A" data-r="0 0 400 100">${boxes.map((b, i) => `<button id="b${i}" data-pe-id="a:${i + 2}:1:A" data-r="${b}">x</button>`).join("")}</div>`;
  it("knows a row of two is a row while one of them is dragged, and a row of one from its style", () => {
    document.body.innerHTML = row("", ["0 0 100 40", "110 0 100 40"]);
    expect(insertionAt(at("#root"), 10, 30, rectOf, at("#b1"))).toMatchObject({ anchor: at("#b0"), position: "before" });
    document.body.innerHTML = row("display: flex", ["0 0 100 40"]);
    expect(insertionAt(at("#root"), 90, 10, rectOf)).toMatchObject({ position: "after", line: { left: 100, width: 0 } });
  });
  it("follows reversed rows, and stays in the row the pointer is in when things wrap", () => {
    document.body.innerHTML = row("", ["300 0 100 40", "190 0 100 40"]);
    expect(insertionAt(at("#root"), 390, 20, rectOf)).toMatchObject({ anchor: at("#b0"), position: "before", line: { left: 400 } });
    document.body.innerHTML = row("", ["0 0 100 40", "110 0 100 40", "0 50 100 40", "110 50 100 40"]);
    // Right of the first row's last one: after it, which is before the next row's first.
    expect(insertionAt(at("#root"), 300, 20, rectOf)).toMatchObject({ anchor: at("#b2"), position: "before", line: { left: 210, top: 0 } });
    expect(insertionAt(at("#root"), 300, 70, rectOf)).toMatchObject({ anchor: at("#b3"), position: "after" });
  });
});
