// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { edgesOf, resizeTo } from "../src/overlay/compose/resize";
import { STANDARD } from "../src/overlay/compose/sizes";

afterEach(() => void (document.body.innerHTML = ""));

function part(html: string, room = 600) {
  document.body.innerHTML = `<div data-pe-id="a.tsx:1:1:A" id="box">${html}</div>`;
  const box = document.getElementById("box")!;
  Object.defineProperty(box, "clientWidth", { value: room });
  return box.firstElementChild!;
}

it("keeps a typed size as it is, and fills the room only when that's asked", () => {
  const el = part('<p style="display:block" class="w-40 h-6" data-pe-id="a.tsx:2:1:A"></p>');
  const typed = (want: { w?: number; h?: number }) => resizeTo(el, want, { screens: STANDARD, exact: true });
  expect(typed({ w: 200 })).toMatchObject({ add: ["w-[200px]"], remove: ["w-40"], w: 200 });
  expect(typed({ w: 192 })).toMatchObject({ add: ["w-48"] });
  expect(typed({ h: 3 })).toMatchObject({ add: ["h-[3px]"], remove: ["h-6"] });
  // A drag to 598 of 600 is all of it; a typed one isn't.
  expect(typed({ w: 598 })).toMatchObject({ add: ["w-[598px]"] });
  expect(typed({ w: Infinity })).toMatchObject({ add: ["w-full"] });
});

it("snaps to the scale and replaces the old size", () => {
  const el = part('<p style="display:block" class="w-full p-2 h-6" data-pe-id="a.tsx:2:1:A"></p>');
  expect(resizeTo(el, { w: 245 })).toMatchObject({ add: ["w-60"], remove: ["w-full"], w: 240 });
  expect(resizeTo(el, { w: 596 })).toMatchObject({ add: [], remove: [] });
  expect(resizeTo(el, { w: 100, h: 24 })).toMatchObject({ add: ["w-24"], remove: ["w-full"] });
});

it("splits size-*, and gives inline text a box", () => {
  expect(resizeTo(part('<i style="display:block" class="size-8" data-pe-id="a.tsx:2:1:A"></i>'), { w: 64 })).toMatchObject({
    add: ["h-8", "w-16"],
    remove: ["size-8"],
  });
  expect(resizeTo(part('<span style="display:inline" data-pe-id="a.tsx:2:1:A">x</span>'), { w: 64 }).add).toEqual([
    "w-16",
    "inline-block",
  ]);
});

it("drags the edge across from where it's pinned", () => {
  expect(edgesOf(part('<p class="absolute right-4 bottom-2" data-pe-id="a.tsx:2:1:A"></p>'))).toEqual({ x: "left", y: "top" });
  expect(edgesOf(part('<p class="absolute left-4 top-2" data-pe-id="a.tsx:2:1:A">x</p>')).x).toBe("right");
});
