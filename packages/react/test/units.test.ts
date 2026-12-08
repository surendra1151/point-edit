// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Patch } from "@point-edit/core";
import { parseUtility } from "../src/inspect/utilities";
import { selectorClasses } from "../src/inspect/cssIndex";
import { buildComponentTree, filterTree, findPath, humanize } from "../src/inspect/pageMap";
import { addedClasses, applyPatch } from "../src/patch/apply";
import { describeOp } from "../src/patch/changes";

describe("parseUtility", () => {
  const key = (cls: string) => parseUtility(cls)?.key ?? null;

  it("groups classes by the property they set", () => {
    expect(key("p-2")).toBe(key("p-6"));
    expect(key("px-4")).not.toBe(key("p-4"));
    expect(key("text-sm")).toBe("font-size");
    expect(key("text-sm/6")).toBe("font-size");
    expect(key("text-slate-500")).toBe("color");
    expect(key("text-center")).toBe("text-align");
    expect(key("border")).toBe("border-width");
    expect(key("border-2")).toBe("border-width");
    expect(key("border-t-4")).toBe("border-width-t");
    expect(key("border-slate-200")).toBe("border-color");
    expect(key("border-transparent")).toBe("border-color");
    expect(key("rounded")).toBe("radius");
    expect(key("rounded-lg")).toBe("radius");
    expect(key("rounded-tl-lg")).toBe("radius-tl");
    expect(key("shadow")).toBe("box-shadow");
    expect(key("shadow-xl")).toBe("box-shadow");
    expect(key("shadow-black/20")).toBe("shadow-color");
    expect(key("bg-cover")).toBe("background-size");
    expect(key("bg-indigo-500")).toBe("background-color");
    expect(key("min-w-0")).toBe("min-w");
    expect(key("flex")).toBe("display");
    expect(key("hidden")).toBe("display");
    expect(key("flex-col")).toBe("flex-direction");
    expect(key("flex-1")).toBe("flex");
  });

  it("separates variants, important and negative values", () => {
    expect(parseUtility("md:hover:p-4")).toMatchObject({ variants: "md:hover", base: "p-4", key: "p" });
    expect(parseUtility("!p-4")).toMatchObject({ variants: "", base: "p-4" });
    expect(parseUtility("p-4!")).toMatchObject({ base: "p-4" });
    expect(parseUtility("-mt-2")).toMatchObject({ base: "mt-2", key: "mt" });
    expect(parseUtility("bg-[url(a:b)]")).toMatchObject({ variants: "", key: "background-color" });
  });

  it("ignores classes it doesn't know", () => {
    expect(parseUtility("legacy-link")).toBeNull();
    expect(parseUtility("group")).toBeNull();
    expect(parseUtility("ring-offset-2")).toBeNull();
  });
});

describe("selectorClasses", () => {
  it("unescapes Tailwind selectors", () => {
    expect(selectorClasses(".hover\\:bg-red-500:hover")).toEqual(["hover:bg-red-500"]);
    expect(selectorClasses(".w-1\\/2")).toEqual(["w-1/2"]);
    expect(selectorClasses(".bg-\\[\\#fff\\]")).toEqual(["bg-[#fff]"]);
    expect(selectorClasses(".\\32 xl\\:p-4")).toEqual(["2xl:p-4"]);
    expect(selectorClasses(".space-x-4 > :not(:last-child)")).toEqual(["space-x-4"]);
    expect(selectorClasses("a.card.is-open, .b")).toEqual(["card", "is-open", "b"]);
  });

  it("does not mistake decimals for classes", () => {
    expect(selectorClasses("[data-x='1.5']")).toEqual([]);
  });
});

describe("applyPatch", () => {
  const patch: Patch = {
    summary: "Make it pop",
    note: "",
    ops: [
      { op: "removeClass", classes: ["shadow-sm", "not-there"] },
      { op: "addClass", classes: ["shadow-xl", "p-4"] },
      { op: "setStyle", property: "color", value: "red" },
      { op: "setText", text: "New title" },
    ],
  };

  const make = () => {
    document.body.innerHTML = `<div class="p-4 shadow-sm" style="color: blue">Old title<span>child</span></div>`;
    return document.body.firstElementChild as HTMLElement;
  };

  it("applies every op and reverts the DOM exactly", () => {
    const el = make();
    const applied = applyPatch(patch, [el]);
    expect(el.className).toBe("p-4 shadow-xl");
    expect(el.style.color).toBe("red");
    expect(el.firstChild!.textContent).toBe("New title");
    expect(el.querySelector("span")!.textContent).toBe("child");
    expect(applied.applied).toBe(true);

    applied.revert();
    expect(el.className).toBe("p-4 shadow-sm");
    expect(el.style.color).toBe("blue");
    expect(el.firstChild!.textContent).toBe("Old title");
    expect(applied.applied).toBe(false);
    expect(el.innerHTML).toBe("Old title<span>child</span>");
  });

  it("puts classes back in their original order", () => {
    document.body.innerHTML = `<div class="a b c d"></div>`;
    const el = document.body.firstElementChild as HTMLElement;
    const applied = applyPatch({ summary: "x", note: "", ops: [{ op: "removeClass", classes: ["b"] }, { op: "addClass", classes: ["e"] }] }, [el]);
    expect(el.className).toBe("a c d e");
    applied.revert();
    expect(el.className).toBe("a b c d");
  });

  it("toggles before and after", () => {
    const el = make();
    const applied = applyPatch(patch, [el]);
    applied.revert();
    applied.reapply();
    expect(el.className).toBe("p-4 shadow-xl");
    applied.reapply(); // no-op while applied
    applied.revert();
    expect(el.className).toBe("p-4 shadow-sm");
  });

  it("applies to every instance and skips detached elements", () => {
    document.body.innerHTML = `<p class="a"></p><p class="a"></p>`;
    const detached = document.createElement("p");
    const els = [...document.querySelectorAll("p"), detached];
    applyPatch({ summary: "x", note: "", ops: [{ op: "addClass", classes: ["b"] }] }, els);
    expect([...document.querySelectorAll("p.b")]).toHaveLength(2);
    expect(detached.classList.contains("b")).toBe(false);
  });

  it("lists added classes and describes ops", () => {
    expect(addedClasses(patch)).toEqual(["shadow-xl", "p-4"]);
    expect(patch.ops.flatMap(describeOp)).toEqual(["−shadow-sm", "−not-there", "+shadow-xl", "+p-4", "color: red", 'text: "New title"']);
  });
});

describe("page map", () => {
  const html = `
    <main data-pe-id="src/App.tsx:1:1:App">
      <section data-pe-id="src/Grid.tsx:3:5:ProjectGrid">
        <article data-pe-id="src/Card.tsx:2:3:ProjectCard"><h3 data-pe-id="src/Card.tsx:3:5:ProjectCard">Atlas</h3></article>
        <article data-pe-id="src/Card.tsx:2:3:ProjectCard"><h3 data-pe-id="src/Card.tsx:3:5:ProjectCard">Beacon</h3></article>
        <article data-pe-id="src/Card.tsx:2:3:ProjectCard"><h3 data-pe-id="src/Card.tsx:3:5:ProjectCard">Comet</h3></article>
      </section>
    </main>`;

  it("groups repeated instances into one row", () => {
    document.body.innerHTML = html;
    const tree = buildComponentTree(document.body);
    expect(tree.map((n) => n.label)).toEqual(["App"]);
    const grid = tree[0].children[0];
    expect(grid.label).toBe("ProjectGrid");
    const cards = grid.children[0];
    expect(cards.label).toBe("ProjectCard");
    expect(cards.elements).toHaveLength(3);
  });

  it("finds the row for an element, and filters with ancestors kept", () => {
    document.body.innerHTML = html;
    const tree = buildComponentTree(document.body);
    const second = document.querySelectorAll("article")[1];
    const path = findPath(tree, second.querySelector("h3")!);
    expect(path).toHaveLength(3);
    expect(path[2]).toBe(tree[0].children[0].children[0].key);

    const filtered = filterTree(tree, "card");
    expect(filtered[0].label).toBe("App");
    expect(filtered[0].children[0].children[0].label).toBe("ProjectCard");
    expect(filterTree(tree, "nothing-matches")).toEqual([]);
  });

  it("humanizes component names", () => {
    expect(humanize("ProjectCard")).toBe("Project card");
    expect(humanize("search_bar")).toBe("Search bar");
  });
});
