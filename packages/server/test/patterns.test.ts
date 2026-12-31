import { describe, expect, it } from "vitest";
import { isPattern, partsFor, PATTERNS, patternFor, patternsFor } from "../src/code/patterns";

const SHELF = ["Accordion", "AlertDialog", "Calendar", "Carousel", "Command", "Dialog", "Drawer", "DropdownMenu", "Popover", "RadioGroup", "Select", "Sheet", "Slider", "Switch", "Textarea", "Toaster", "ToggleGroup", "Tooltip"];
const first = (ask: string) => patternsFor(ask).flatMap((p) => partsFor(p, SHELF))[0];

describe("which part a request is about", () => {
  it.each([
    ["a dropdown to pick a country", "Select"],
    ["a menu with Edit, Copy and Delete", "DropdownMenu"],
    ["a small popover with display settings", "Popover"],
    ["a modal to edit the profile name", "Dialog"],
    ["ask are you sure before deleting the account", "AlertDialog"],
    ["frequently asked questions that open one at a time", "Accordion"],
    ["an image slider with arrows", "Carousel"],
    ["a slider for the price range", "Slider"],
    ["a search box that suggests commands as I type", "Command"],
    ["a date picker for the start date", "Calendar"],
    ["a hint when I hover the info icon", "Tooltip"],
    ["a notification that says Saved and goes away", "Toaster"],
  ])("%s: %s", (ask, part) => expect(first(ask)).toBe(part));

  it("isn't about any in an ordinary change", () => {
    for (const ask of ["make the title bigger", "move the logo to the right", "a chart of sales by month", "a table of contents", "update the notification settings title"]) expect(patternsFor(ask)).toEqual([]);
  });

  it("can be about several, in the order they're said", () => {
    expect(patternsFor("a modal with a date picker and a slider").map((p) => p.name)).toEqual(["Modal dialog", "Date picker", "Slider"]);
  });

  it("takes something close only where there's none of its own", () => {
    const drawer = PATTERNS.find((p) => p.name.startsWith("Drawer"))!;
    expect(partsFor(drawer, ["Dialog", "Sheet"])).toEqual(["Sheet"]);
    expect(partsFor(drawer, ["Dialog", "Button"])).toEqual(["Dialog"]);
  });

  it("has a guide for all that's hard to build", () => {
    expect(patternFor("a drawer with filters")?.guide).toContain("Escape");
    expect(patternFor("a card")).toBeNull();
    expect(isPattern("Dialog") && !isPattern("Input")).toBe(true);
  });
});
