// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { allowed, canUngroup, emptyIn, groupLayout, layersOf, lockedAt, matching, pathTo, placeAt, setLocked, unlocked, type Layer } from "../src/overlay/compose/layers";

const at = (selector: string) => document.querySelector(selector)!;
const id = (line: number, name = "A") => `data-pe-id="src/${name}.tsx:${line}:5:${name}"`;
const outline = (l: Layer): string => `${l.label}${l.copies.length > 1 ? `:${l.text}` : ""}${l.children.length ? `(${l.children.map(outline).join(" ")})` : ""}`;
const rows = (l: Layer): Layer[] => [l, ...l.children.flatMap(rows)];
const row = (label: string) => rows(layersOf(at("main"))).find((l) => l.label === label)!;

beforeEach(() => {
  for (const el of document.querySelectorAll("[data-pe-id]")) setLocked(el, false);
  document.body.innerHTML = `
    <main ${id(1)}>
      <section ${id(2)} data-layer="Hero"><h1 ${id(3)}>Hello</h1><p ${id(4)} class="lead">Text</p></section>
      <div class="from-a-library"><button ${id(5)}>Go</button></div>
      <ul ${id(6)}><li ${id(7)}>One</li><li ${id(7)}>Two</li><li ${id(7)}>Three</li></ul>
      <article ${id(2, "Card")}><h3 ${id(3, "Card")}>x</h3></article>
      <article ${id(2, "Card")}><h3 ${id(3, "Card")}>y</h3></article>
    </main>`;
});

describe("the layer tree", () => {
  it("nests as the code does: names, a row for each of a list's items and each use of a component", () => {
    expect(outline(layersOf(at("main")))).toBe("A(Hero(Heading Text) Button List(List item:One List item:Two List item:Three) Card(Heading) Card(Heading))");
  });
  it("finds the way to an element, also in another copy of a repeated one", () => {
    const tree = layersOf(at("main"));
    expect(pathTo(tree, at("h1"))).toEqual(["0", "0/0", "0/0/0"]);
    expect(pathTo(tree, document.querySelectorAll("li")[2])).toEqual(["0", "0/2", "0/2/2"]);
    expect(pathTo(tree, document.body)).toEqual([]);
  });
  it("searches names, tags and words, and keeps what holds a match", () => {
    const found = (q: string) => {
      const hit = matching(layersOf(at("main")), q);
      return hit && outline(hit);
    };
    expect(found("hero")).toBe("A(Hero)");
    expect(found("h1")).toBe("A(Hero(Heading))");
    expect(found("one")).toBe("A(List(List item:One))");
    expect(found("zzz")).toBeNull();
  });
});

describe("locks", () => {
  it("cover what's inside, let a click through to what's behind, and outlive a redraw", () => {
    setLocked(at("section"), true);
    expect(lockedAt(at("h1"))).toBe(at("section"));
    expect(unlocked(at("h1"))).toBe(at("main"));
    expect(unlocked(at("button"))).toBe(at("button"));
    document.body.innerHTML = document.body.innerHTML.replaceAll("A.tsx:2:", "A.tsx:9:");
    expect(lockedAt(at("h1"))).toBe(at("section"));
    setLocked(at("section"), false);
    expect(lockedAt(at("h1"))).toBeNull();
  });
  it("let nothing be dropped in, only beside", () => {
    setLocked(at("section"), true);
    expect(placeAt(row("Hero"), "inside-end", [at("button")])).toMatchObject({ refused: true, why: expect.stringContaining("locked") });
    expect(placeAt(row("Heading"), "after", [at("button")])).toMatchObject({ refused: true });
    expect(placeAt(row("Hero"), "after", [at("button")]).refused).toBeUndefined();
  });
});

describe("dropping on a layer", () => {
  it("follows what HTML allows, for every part", () => {
    expect(placeAt(row("List"), "inside-end", [at("button")])).toMatchObject({ refused: true, why: "A list holds only list items" });
    expect(placeAt(row("Hero"), "inside-end", [at("button"), at("li")])).toMatchObject({ refused: true, why: "A list item goes only in a list" });
  });
  it("goes beside the whole list, not between its items", () => {
    expect(placeAt(row("List item"), "after", [])).toMatchObject({ anchor: document.querySelectorAll("li")[2], outside: true });
  });
  it("goes between a list's items when it's one of them", () => {
    const items = document.querySelectorAll("li");
    const second = rows(layersOf(at("main"))).find((l) => l.el === items[1])!;
    expect(placeAt(second, "before", [items[2]])).toMatchObject({ anchor: items[1], position: "before" });
    expect(placeAt(second, "before", [items[2]]).outside).toBeUndefined();
    expect(placeAt(second, "before", [at("button")])).toMatchObject({ refused: true });
  });
  it("never goes inside what's being moved", () => {
    expect(placeAt(row("Heading"), "after", [at("section"), at("button")])).toMatchObject({ refused: true, why: expect.stringContaining("inside themselves") });
    // Beside one of them is fine: they gather there.
    expect(allowed({ anchor: at("section"), position: "after", line: { left: 0, top: 0, width: 0, height: 0 } }, [at("section"), at("button")]).refused).toBeUndefined();
  });
});

describe("groups", () => {
  const layout = (style: string, cls = "") => {
    document.body.innerHTML = `<div style="${style}" class="${cls}" ${id(1)}><p ${id(2)}>a</p><p ${id(3)}>b</p></div>`;
    return groupLayout([...document.querySelectorAll("p")]);
  };
  it("lay out their parts as they were", () => {
    expect(layout("display:flex;column-gap:12px;align-items:center;flex-wrap:wrap")).toMatchObject({ flow: "row", gap: 12, align: "center", wrap: true });
    expect(layout("display:flex;flex-direction:column-reverse;row-gap:8px")).toMatchObject({ flow: "column", gap: 8, reverse: true });
    expect(layout("display:grid;row-gap:16px")).toMatchObject({ flow: "column", gap: 16 });
    expect(layout("", "space-y-4")).toMatchObject({ flow: "column" });
    expect(layout("")).toEqual({ flow: "plain" });
  });
  it("can be taken apart when they're plain containers", () => {
    expect(canUngroup(at("section"))).toBe(true);
    expect(canUngroup(at("ul"))).toBe(false);
  });
});

describe("empty containers", () => {
  it("are pointed out when they're room for something, not decoration", () => {
    document.body.innerHTML = `<div ${id(1)}><div id="row" style="display:flex" ${id(2)}></div><div style="display:flex;background-color:rgb(1,2,3)" ${id(3)}></div><div ${id(4)}></div><div style="display:flex" ${id(5)}>x</div></div>`;
    for (const el of document.querySelectorAll("div")) el.getBoundingClientRect = () => ({ width: 100, height: 64, left: 0, top: 0, right: 100, bottom: 64, x: 0, y: 0 }) as DOMRect;
    expect(emptyIn(document.body.firstElementChild!).map((e) => e.id)).toEqual(["row"]);
  });
});
