// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { layoutAt } from "../src/overlay/compose/layout";

const size = (el: Element, width: number, height = 100) => {
  Object.defineProperty(el, "offsetWidth", { value: width });
  Object.defineProperty(el, "offsetHeight", { value: height });
  Object.defineProperty(el, "clientWidth", { value: width });
};
const setUp = (style: string) => {
  document.body.innerHTML = `<main style="background-color: rgb(1, 2, 3)"><div id="box" style="${style}"><p id="a">a</p><p id="b">b</p></div></main>`;
  const [box, a, b] = ["box", "a", "b"].map((id) => document.getElementById(id)!);
  size(box, 600);
  size(a, 200);
  size(b, 360);
  return { box, a, b };
};
const label = (el: Element) => (el.id === "a" ? "Stats" : undefined);

it("gives the full room when things are below each other", () => {
  const { a } = setUp("padding-left: 20px; padding-right: 20px");
  expect(layoutAt(a, "after", label)).toMatchObject({ width: 560, flow: "column", background: "rgb(1, 2, 3)", beside: [{ label: "Stats", width: 200 }, { label: "p", width: 360 }] });
});
it("gives about the neighbour's share when they are side by side", () => {
  const { a, box } = setUp("display: flex; column-gap: 12px");
  expect(layoutAt(a, "before", label)).toMatchObject({ width: 200, flow: "row", gap: 12 });
  expect(layoutAt(box, "inside-end", label)).toMatchObject({ width: 600, flow: "row", beside: [{ label: "Stats" }, { label: "p" }] });
});
it("says nothing about what isn't drawn", () => {
  document.body.innerHTML = `<div><p id="a">a</p></div>`;
  expect(layoutAt(document.getElementById("a")!, "after", label)).toBeUndefined();
});

it("says how the page's own buttons look, the filled one before quiet ones", () => {
  const { a } = setUp("");
  const add = (style: string) => {
    const b = document.body.appendChild(document.createElement("button"));
    b.setAttribute("style", style);
    size(b, 80, 36);
  };
  add("background-color: rgb(139, 30, 91); color: rgb(255, 255, 255); border-top-left-radius: 14px");
  add("color: rgb(0, 0, 0)");
  expect(layoutAt(a, "after", label)?.looks?.find((l) => l.of === "button")?.css).toMatchObject({ background: "rgb(139, 30, 91)", radius: "14px", height: "36px" });
});
