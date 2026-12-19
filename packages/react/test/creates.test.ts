import { describe, expect, it } from "vitest";
import { creates } from "../src/overlay/creates";

describe("creates", () => {
  it("knows a request for a new component, whatever is selected", () => {
    for (const text of [
      "Create me a new component",
      "create a component",
      "please build a PricingCard component below the stats",
      "Can you make me a weather card component",
      "I want to create a new component",
      "a new component",
    ]) {
      expect(creates(text, false), text).toBe(true);
      expect(creates(text, true), text).toBe(true);
    }
  });

  it("takes “add a …” as new only when nothing is selected", () => {
    for (const text of ["add a chart below the stats", "Create a pricing card", "make me two cards", "I need a login form"]) {
      expect(creates(text, false), text).toBe(true);
      expect(creates(text, true), text).toBe(false);
    }
  });

  it("leaves changes alone", () => {
    for (const text of [
      "make it bigger",
      "make the text bigger",
      "make this component wider",
      "move this component below the stats",
      "why is this component clipped",
      "use a darker blue",
      "hello",
    ])
      expect(creates(text, false), text).toBe(false);
  });
});
