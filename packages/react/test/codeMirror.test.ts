// @vitest-environment happy-dom
import { undo } from "@codemirror/commands";
import { describe, expect, it } from "vitest";
import {
  changeBetween,
  createState,
  diagnosticsOf,
  editsSinceSave,
  indentOf,
  problemsOf,
  shown,
  showOnly,
} from "../src/overlay/codeMirror";

const CODE = ["import a from 'a';", "", "function One() {", "  return 1;", "}", "", "function Two() {}", ""].join("\n");
const open = () => createState(CODE, "src/A.tsx", () => {});
const line = (state: ReturnType<typeof open>, n: number) => state.doc.line(n);

describe("showing one component", () => {
  const one = () => {
    const state = open();
    return state.update({ effects: showOnly.of({ from: line(state, 3).from, to: line(state, 5).to }) }).state;
  };

  it("keeps the rest of the file when everything on show is replaced", () => {
    const state = one();
    const next = state.update({ changes: { from: 0, to: state.doc.length, insert: "" } }).state;
    expect(next.doc.toString()).toBe("import a from 'a';\n\n\n\nfunction Two() {}\n");
  });

  it("doesn't join its first or last line to a hidden one", () => {
    const state = one();
    const { from, to } = state.field(shown)!;
    expect(state.update({ changes: { from: from - 1, to: from } }).state.doc.toString()).toBe(CODE);
    expect(state.update({ changes: { from: to, to: to + 1 } }).state.doc.toString()).toBe(CODE);
  });

  it("lets you type at its very start and end", () => {
    let state = one();
    state = state.update({ changes: { from: line(state, 3).from, insert: "// top\n" } }).state;
    state = state.update({ changes: { from: state.field(shown)!.to, insert: "\n// end" } }).state;
    expect(state.doc.toString()).toBe(
      CODE.replace("function One() {\n  return 1;\n}", "// top\nfunction One() {\n  return 1;\n}\n// end"),
    );
    expect(state.sliceDoc(state.field(shown)!.from, state.field(shown)!.to)).toMatch(/^\/\/ top[^]*\/\/ end$/);
  });

  it("keeps the cursor inside", () => {
    const state = one();
    const next = state.update({ selection: { anchor: 0, head: state.doc.length } }).state;
    expect(next.sliceDoc(next.selection.main.from, next.selection.main.to)).toBe("function One() {\n  return 1;\n}");
  });

  it("still undoes an edit made to the whole file", () => {
    let state = open();
    state = state.update({ changes: { from: 0, insert: "// x\n" }, userEvent: "input" }).state;
    state = state.update({ effects: showOnly.of({ from: line(state, 4).from, to: line(state, 6).to }) }).state;
    undo({ state, dispatch: (tr) => (state = tr.state) });
    expect(state.doc.toString()).toBe(CODE);
  });
});

it("follows a saved position through later edits", () => {
  const state = open();
  const next = state.update({ changes: { from: 0, insert: "// one\n// two\n" } }).state;
  expect(next.doc.lineAt(next.field(editsSinceSave).mapPos(line(state, 3).from, -1)).text).toBe("function One() {");
});

it("turns check messages into problems on their lines", () => {
  const problems = problemsOf([
    { id: "parse", label: "Parses", status: "fail", problems: ["Expected corresponding JSX closing tag. (4:9)"] },
    { id: "types", label: "Types", status: "fail", problems: ["Cannot find name 'x'. (line 3, 5)", "No line here"] },
    { id: "lint", label: "Lint", status: "pass", problems: [] },
  ]);
  expect(problems).toEqual([
    { check: "Parses", message: "Expected corresponding JSX closing tag.", line: 4, column: 10 },
    { check: "Types", message: "Cannot find name 'x'.", line: 3, column: undefined },
    { check: "Types", message: "No line here", line: undefined, column: undefined },
  ]);
  const state = open();
  const [, second] = diagnosticsOf(state, problems, "error");
  expect(state.sliceDoc(second.from, second.to)).toBe("function One() {");
});

it("finds the smallest change and the file's indentation", () => {
  expect(changeBetween("abcd", "abXcd")).toEqual({ from: 2, to: 2, insert: "X" });
  expect(changeBetween("aa", "aaa")).toEqual({ from: 2, to: 2, insert: "a" });
  expect(indentOf("a {\n    b {\n        c\n")).toBe("    ");
  expect(indentOf("a {\n\tb\n")).toBe("\t");
  expect(indentOf("a")).toBe("  ");
});
