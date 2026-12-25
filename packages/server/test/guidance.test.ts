import { describe, expect, it } from "vitest";
import { draftGuidance, repairGuidance } from "../src/compose/guidance";

describe("draft planning", () => {
  it("selects relevant checks without copying request text into instructions", () => {
    const text = draftGuidance("cart undo with SECRET", "Order.tsx");
    expect(text).toContain("undo snapshots");
    expect(text).toContain("prior row");
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("keyboard operation");
  });
  it("keeps JSX free of TS recommendations and handles compound interactions", () => {
    const text = draftGuidance("dialog containing a list", "Picker.jsx");
    expect(text).toContain("Plain JSX");
    expect(text).not.toContain("Strict TSX");
    expect(text).toContain("keyboard operation");
    expect(text).toContain("stable row IDs");
  });
  it("retains diagnostics and escalates repeated type errors", () => {
    const issue = "Types:\n- string is not assignable to number";
    const text = repairGuidance(issue, true);
    expect(text).toContain(issue);
    expect(text).toContain("every update");
    expect(text).toContain("different, simpler way");
    expect(text).toContain("typed option");
    expect(repairGuidance(issue, false)).not.toContain("different, simpler way");
  });
});

it("decomposes only applicable tasks and escalates repeated repairs without interpolating user text", async () => {
  const {taskSteps,repairStrategy}=await import("../src/compose/guidance");
  expect(taskSteps("a decorative banner")).toEqual([]);
  const steps=taskSteps("SECRET filter quantities, validate and undo");
  expect(steps).toHaveLength(4);
  expect(steps.join(" ")).not.toContain("SECRET");
  expect(repairStrategy(0,0)).toBe("");
  expect(repairStrategy(0,2)).toContain("first divergence");
  expect(repairStrategy(2,0)).toContain("minimal edit");
});
