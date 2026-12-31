// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { asksElement, describedAs, elementAsk, partsNamed } from "../src/overlay/compose/elementAsk";

describe("asking for an element in words", () => {
  it.each([
    ["add a button", { kind: "button" }],
    ["Please add a new button.", { kind: "button" }],
    ["add a Save button", { kind: "button", text: "Save" }],
    ["add a button that says “Save all”", { kind: "button", text: "Save all" }],
    ["create a badge called Beta", { kind: "badge", text: "Beta" }],
    ["add a text field", { kind: "input" }],
    ["add a dropdown", { kind: "select" }],
    ["add a select below the form", { kind: "select", where: { position: "after", side: "column", near: "form" } }],
    ["add a dropdown with Red, Green and Blue", { kind: "select", text: "Red\nGreen\nBlue" }],
    ["add a drop-down with options small, medium, large in the header", { kind: "select", text: "small\nmedium\nlarge", where: { position: "inside-end", near: "header" } }],
    ["add a dropdown with icons and search", { kind: "select", request: "a dropdown with icons and search" }],
    ["add a button that says “Talk to us”", { kind: "button", text: "Talk to us" }],
    ["add a button “Sign in” below the form", { kind: "button", text: "Sign in", where: { position: "after", side: "column", near: "form" } }],
    ["add a button called Add to cart", { kind: "button", text: "Add to cart" }],
    ["add a button called Add to cart in the header", { kind: "button", text: "Add to cart", where: { position: "inside-end", near: "header" } }],
    ["add a badge below \"Save to disk\"", { kind: "badge", where: { position: "after", side: "column", near: "Save to disk" } }],
    ["add a button to this page", { kind: "button" }],
    ["add a button below Save changes", { kind: "button", where: { position: "after", side: "column", near: "Save changes" } }],
    ["add a Cancel button next to the Save changes button", { kind: "button", text: "Cancel", where: { position: "after", side: "row", near: "Save changes button" } }],
    ["add a heading at the top of the settings section", { kind: "heading", where: { position: "inside-start", near: "settings section" } }],
    ["add a blue button in the header", { kind: "button", request: "a blue button", where: { position: "inside-end", near: "header" } }],
    ["add a button that opens the menu in the header", { kind: "button", request: "a button that opens the menu in the header" }],
    ["add a link to the docs", { kind: "link", request: "a link to the docs" }],
  ] as const)("%s", (text, ask) => {
    expect(asksElement(text)).toBe(true);
    expect(elementAsk(text)).toEqual({ text: undefined, request: undefined, where: undefined, ...ask });
  });

  it.each([
    "add a pricing card",
    "add a dropdown menu",
    "add a button component",
    "add a text shadow",
    "add an image background",
    "add a list of team members",
    "add a button to each row",
    "add three buttons",
    "make the button bigger",
    "add a border",
  ])("isn't one: %s", (text) => expect(asksElement(text)).toBe(false));

  it("reads a description on its own", () => {
    expect(describedAs("Save button")).toMatchObject({ kind: "button", text: "Save" });
    expect(describedAs("a round avatar")).toBeNull();
  });
});

describe("the part someone means", () => {
  const show = (html: string) => {
    document.body.innerHTML = html;
    for (const [i, e] of document.querySelectorAll("body *").entries()) {
      e.getClientRects = () => [{}] as never;
      e.setAttribute("data-pe-id", `src/${e.getAttribute("c") ?? "App"}.tsx:${i + 1}:1:${e.getAttribute("c") ?? "App"}`);
    }
  };
  const named = (near: string) => partsNamed(document, near).map((e) => e.localName);
  it("goes by what it says, its component or its tag", () => {
    show(`<header>Acme</header><section c="Settings"><h2 c="Settings">Hi</h2><div c="Settings"><button c="Settings"><span c="Settings">Save changes</span></button></div></section>`);
    expect(named("save changes")).toEqual(["button"]);
    expect(named("Save changes button")).toEqual(["button"]);
    expect(named("settings section")).toEqual(["section"]);
    expect(named("header")).toEqual(["header"]);
    expect(named("nothing like that")).toEqual([]);
  });
  it("finds all of them when it isn't clear", () => {
    show(`<button>Open</button><button>Open</button>`);
    expect(named("Open")).toHaveLength(2);
  });
});

it("ready-made blocks go in as they are, and described ones are for the AI", () => {
  expect(elementAsk("add a modal below the table")).toEqual({ kind: "modal", where: { position: "after", side: "column", near: "table" } });
  expect(asksElement("add an accordion")).toBe(true);
  expect(asksElement("add a card")).toBe(true);
  for (const more of ["add a card with our prices", "add a pricing card", "add a card called Pricing", "add a modal that asks for an email"]) expect(asksElement(more)).toBe(false);
});
