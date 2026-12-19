// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { coveredByCopy, originalOf, replacementFor } from "../src/inspect/twins";

const CELL = '<span data-pe-id="src/Cell.tsx:3:5:Cell"><b>Acme</b></span>';
const rect = (x: number, y: number) => ({ x, y }) as DOMRect;
const at = (el: Element, x: number, y: number) => vi.spyOn(el, "getBoundingClientRect").mockReturnValue(rect(x, y));
const all = (selector: string) => Array.from(document.querySelectorAll(selector));

describe("a copy an app draws over its original", () => {
  let cell: Element;
  let copy: Element;
  beforeEach(() => {
    document.body.innerHTML = `<div id="table">${CELL}</div><div id="hover">${CELL}</div>`;
    [cell, copy] = all("span");
  });

  it("selects the original, at the same part of it", () => {
    const stack = [copy.firstElementChild!, copy, cell.firstElementChild!, cell];
    expect(originalOf(copy.firstElementChild!, stack)).toBe(cell.firstElementChild);
    expect(coveredByCopy(cell, stack)).toBe(true);
  });

  it("leaves anything else alone", () => {
    cell.firstElementChild!.textContent = "Other";
    const stack = [copy, cell];
    expect(originalOf(copy, stack)).toBe(copy);
    expect(coveredByCopy(cell, stack)).toBe(false);
  });
});

describe("a selected element that left the page", () => {
  it("is replaced by the same text nearest to where it was, not by position in the list", () => {
    document.body.innerHTML = CELL + CELL.replace("Acme", "Other") + CELL;
    const [first, other, last] = all("span");
    at(first, 0, 0);
    at(other, 0, 100);
    at(last, 0, 200);
    const gone = first.cloneNode(true) as Element;
    expect(replacementFor(gone, rect(0, 190), [first, other, last])).toBe(last);
  });

  it("is replaced by new text only at the same spot", () => {
    document.body.innerHTML = CELL.replace("Acme", "Renamed");
    const [renamed] = all("span");
    at(renamed, 0, 100);
    const gone = document.createElement("div");
    gone.innerHTML = CELL;
    expect(replacementFor(gone.firstElementChild!, rect(0, 110), [renamed])).toBe(renamed);
    expect(replacementFor(gone.firstElementChild!, rect(0, 400), [renamed])).toBeNull();
  });
});
