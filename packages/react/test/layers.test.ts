import { describe, expect, it } from "vitest";
import { compareLayers } from "../src/inspect/cssIndex";

describe("compareLayers", () => {
  const rank = new Map([["base", 0], ["ui", 1], ["ui.reset", 2], ["ui.parts", 3], ["app", 4]]);
  const wins = (a: string | null, b: string | null) => compareLayers(a, b, rank) > 0;

  it("later layers win, and styles outside any layer beat them", () => {
    expect(wins("app", "base")).toBe(true);
    expect(wins("base", "app")).toBe(false);
    expect(wins(null, "app")).toBe(true);
    expect(compareLayers("app", "app", rank)).toBe(0);
  });

  it("styles directly in a layer beat its sublayers, which are ordered among themselves", () => {
    expect(wins("ui", "ui.reset")).toBe(true);
    expect(wins("ui.reset", "ui")).toBe(false);
    expect(wins("ui.parts", "ui.reset")).toBe(true);
    expect(wins("app", "ui.parts")).toBe(true);
  });
});
