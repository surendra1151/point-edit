// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { newAt } from "../src/overlay/compose/elements";

const same = (el: Element) => () => el;
const page = (html: string) => {
  document.body.innerHTML = `<main>${html}</main>`;
  return document.querySelector("main")!;
};

it("finds what's new also when the old element became it", () => {
  const main = page("<h2>Old</h2><p>Rest</p>");
  const before = newAt(main.children[0], "before", same);
  main.children[0].textContent = "New";
  main.children[0].insertAdjacentHTML("afterend", "<h2>Old</h2>");
  expect(before()?.textContent).toBe("New");
});

it("finds it after, inside, and in a row made for the two", () => {
  const main = page("<b>One</b><i>Two</i>");
  const after = newAt(main.children[0], "after", same);
  const end = newAt(main, "inside-end", same);
  // Not there yet.
  expect(after()).toBeNull();
  expect(end()).toBeNull();
  main.children[0].insertAdjacentHTML("afterend", "<u>New</u>");
  expect(after()?.tagName).toBe("U");
  expect(end()?.tagName).toBe("I");
  const row = newAt(main.children[2], "after", same, true);
  main.children[2].outerHTML = "<div><i>Two</i><s>New</s></div>";
  expect(row()?.tagName).toBe("S");
});
