import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.resetModules());

it("sets inert the way each React version writes it to the page", async () => {
  for (const [version, value] of [["18.3.1", ""], ["19.0.0", true], ["19.3.1", true]] as const) {
    vi.resetModules();
    vi.doMock("react", () => ({ version }));
    expect((await import("../src/overlay/inert")).INERT).toEqual({ inert: value });
  }
});
