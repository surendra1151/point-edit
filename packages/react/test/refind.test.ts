// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { refind } from "../src/overlay/compose/useEdits";

const row = (line: number, text: string) => `<p class="a" data-pe-id="src/A.tsx:${line}:5:A">${text}</p>`;
afterEach(() => void (document.body.innerHTML = ""));

describe("finding a drop's element again", () => {
  it("finds the same one after a redraw moved its line, also among equals", () => {
    document.body.innerHTML = row(3, "x") + row(4, "x") + row(5, "y");
    const find = refind(document.querySelectorAll("p")[1]);
    document.body.innerHTML = `<hr data-pe-id="src/A.tsx:3:5:A">` + row(4, "x") + row(5, "x") + row(6, "y");
    expect(find()?.getAttribute("data-pe-id")).toBe("src/A.tsx:5:5:A");
  });
  it("gives up when it can't tell which one it is", () => {
    document.body.innerHTML = row(3, "x") + row(4, "x");
    const find = refind(document.querySelectorAll("p")[1]);
    document.body.innerHTML = row(3, "x") + row(4, "x") + row(5, "x");
    expect(find()).toBeNull();
    document.body.innerHTML = row(3, "z");
    expect(find()).toBeNull();
  });
});
