import { expect, it } from "vitest";
import type { DesignStyle } from "@point-edit/core";
import { groupsOf, keepOne } from "../src/overlay/design/Similar";

const color = (name: string, count: number, like?: string, from: DesignStyle["from"] = "app"): DesignStyle => ({ kind: "color", name, value: "#000", from, count, uses: [], like });
const names = (styles: DesignStyle[]) => groupsOf(styles, "color").map((g) => g.map((s) => s.name));

it("puts values that are nearly the same in one group, the most used first", () => {
  // `b` is nearly `a`, and `c` nearly `b`: one question, not two.
  expect(names([color("c", 1, "b"), color("b", 2, "a"), color("a", 9), color("other", 3)])).toEqual([["a", "b", "c"]]);
  expect(names([color("a", 1, "b"), color("b", 1, "a")]).flat().length).toBeLessThanOrEqual(4);
});

it("asks only when one of them has a name the others can use", () => {
  expect(names([color("#111", 1, "#222", "code"), color("#222", 9, undefined, "code")])).toEqual([]);
  expect(names([color("#111", 1, "ink", "code"), color("ink", 0)])).toEqual([["#111", "ink"]]);
});

it("changes every other value that's used to the one that's kept", () => {
  const [group] = groupsOf([color("c", 1, "a"), color("b", 2, "a"), color("a", 9)], "color");
  expect(keepOne(group, group[1])).toEqual({ do: "replace", kind: "color", name: "a", also: ["c"], with: "b" });
});

it("gives the shared name the value that's kept, when that one has no name or was picked", () => {
  const indigo = { ...color("indigo", 5), editable: true };
  const hex = { ...color("#6366f1", 1, "indigo", "code"), value: "#6366f1" };
  const [group] = groupsOf([hex, indigo], "color");
  const both = { do: "replace", kind: "color", name: "#6366f1", also: [], with: "indigo" };
  expect(keepOne(group, indigo)).toEqual(both);
  expect(keepOne(group, hex)).toEqual({ ...both, value: "#6366f1" });
  expect(keepOne(group, "#ff0000")).toEqual({ ...both, value: "#ff0000" });
  // A spacing step has no value of its own to change.
  expect(keepOne([color("4", 5), hex], hex)).toBeNull();
});
