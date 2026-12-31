// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { isAllOf } from "../src/inspect/componentInfo";
import { titleOf } from "../src/inspect/title";

afterEach(() => void (document.body.innerHTML = ""));
const $ = (selector: string) => document.querySelector(selector)!;

it("names a part by what it is and says", () => {
  document.body.innerHTML = `<button>  Save
    now </button><input placeholder="Email"><h2>Plans</h2><div id="row" style="display:flex">a<b>b</b></div><svg aria-label="Close"></svg>`;
  expect(titleOf($("button"))).toMatchObject({ name: "Button", text: "Save now" });
  expect(titleOf($("input"))).toMatchObject({ name: "Field", text: "Email" });
  expect(titleOf($("h2"))).toMatchObject({ name: "Heading", text: "Plans" });
  expect(titleOf($("#row")).name).toBe("Row");
  expect(titleOf($("svg"))).toMatchObject({ name: "Icon", text: "Close" });
});

it("names a component's outer element by the component", () => {
  document.body.innerHTML = "<section><button>Go</button></section>";
  expect(titleOf($("section"), "Welcome")).toEqual({ name: "Welcome" });
});

it("takes a part for the whole item only when nothing is next to it", () => {
  document.body.innerHTML = "<ul><li id=one> <a>Home</a> </li><li id=two><i></i><a>Work</a></li><li id=three>• <a>Play</a></li></ul>";
  expect(isAllOf($("#one"), $("#one"))).toBe(true);
  expect(isAllOf($("#one"), $("#one a"))).toBe(true);
  expect(isAllOf($("#two"), $("#two a"))).toBe(false);
  expect(isAllOf($("#three"), $("#three a"))).toBe(false);
  expect(isAllOf($("#one"), $("#two a"))).toBe(false);
});
