import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHANGED_IN_CODE, GONE_FROM_CODE, type SourceEdit, type SourceOp } from "@point-edit/core";
import { createApplyService, editSource, resolveProjectFile, unifiedDiff } from "../src/index";
import { lookUp } from "../src/sourceEdit";

/** Finds the element whose opening tag starts with `marker` and builds an edit for it, as data-pe-id would. */
function at(code: string, marker: string, ops: SourceOp[], id = "c1"): SourceEdit {
  const index = code.indexOf(marker);
  if (index < 0) throw new Error(`marker not found: ${marker}`);
  const before = code.slice(0, index);
  const line = before.split("\n").length;
  const column = index - before.lastIndexOf("\n");
  return { id, file: "src/Card.tsx", line, column, ops };
}

const add = (...classes: string[]): SourceOp => ({ op: "addClass", classes });
const remove = (...classes: string[]): SourceOp => ({ op: "removeClass", classes });

function edit(code: string, marker: string, ...ops: SourceOp[]) {
  return editSource(code, "src/Card.tsx", [at(code, marker, ops)]);
}

describe("editSource: classes", () => {
  it("edits a string className and leaves the rest of the file untouched", () => {
    const code = `export function Card() {\n  // keep me\n  return <div   className="p-4 shadow-sm"  id='x'>Hi</div>;\n}\n`;
    const result = edit(code, "<div", remove("shadow-sm"), add("shadow-xl", "ring-2"));
    expect(result.outcomes).toEqual([{ id: "c1", ok: true }]);
    expect(result.code).toBe(code.replace(`"p-4 shadow-sm"`, `"p-4 shadow-xl ring-2"`));
  });

  it("handles {'…'} and template strings without expressions, keeping the quote style", () => {
    expect(edit(`const A = () => <p className={'a b'} />;`, "<p", add("c")).code).toBe(`const A = () => <p className={'a b c'} />;`);
    expect(edit("const A = () => <p className={`a b`} />;", "<p", remove("a")).code).toBe("const A = () => <p className={`b`} />;");
  });

  it("edits the static parts of a template string around expressions", () => {
    const code = "const A = ({ on }) => <p className={`px-4 ${on ? 'ring' : ''} text-sm`} />;";
    expect(edit(code, "<p", remove("text-sm"), add("font-bold")).code).toBe(
      "const A = ({ on }) => <p className={`px-4 ${on ? 'ring' : ''} font-bold`} />;",
    );
    // Removing everything after an expression keeps the template valid.
    expect(edit(code, "<p", remove("text-sm")).code).toBe("const A = ({ on }) => <p className={`px-4 ${on ? 'ring' : ''}`} />;");
    // Adding after an expression that ends the template needs a space.
    const ends = "const A = ({ on }) => <p className={`px-4 ${on}`} />;";
    expect(edit(ends, "<p", add("mt-2")).code).toBe("const A = ({ on }) => <p className={`px-4 ${on} mt-2`} />;");
  });

  it("edits string arguments of cn() and clsx()", () => {
    const code = `const A = ({ active }) => <a className={cn("px-3 py-1", active && "bg-amber-400", "rounded")} />;`;
    expect(edit(code, "<a", remove("rounded"), add("rounded-lg")).code).toBe(
      `const A = ({ active }) => <a className={cn("px-3 py-1 rounded-lg", active && "bg-amber-400", "")} />;`,
    );
    expect(edit(code, "<a", remove("bg-amber-400")).code).toContain(`active && ""`);
    const noStrings = `const A = ({ c }) => <a className={clsx(c)} />;`;
    expect(edit(noStrings, "<a", add("flex")).code).toBe(`const A = ({ c }) => <a className={clsx("flex", c)} />;`);
  });

  it("adds a className attribute when there is none", () => {
    expect(edit(`const A = () => <section>Hi</section>;`, "<section", add("p-4")).code).toBe(
      `const A = () => <section className="p-4">Hi</section>;`,
    );
  });

  it("refuses what it can't edit exactly, with a reason", () => {
    const computed = edit(`const A = ({ cls }) => <p className={cls} />;`, "<p", add("x"));
    expect(computed.outcomes[0]).toMatchObject({ ok: false, reason: expect.stringContaining("computed (cls)") });
    expect(computed.code).toBe(`const A = ({ cls }) => <p className={cls} />;`);

    const fromProps = edit(`const A = () => <p className="a" />;`, "<p", remove("b"));
    expect(fromProps.outcomes[0]).toMatchObject({ ok: false, reason: expect.stringContaining("comes from props") });

    const spread = edit(`const A = (props) => <p {...props} />;`, "<p", add("x"));
    expect(spread.outcomes[0]).toMatchObject({ ok: false, reason: expect.stringContaining("spread") });
  });

  it("applies several changes to one element in order, and skips only the one that fails", () => {
    const code = `const A = () => <div className="p-2 shadow-sm">x</div>;`;
    const result = editSource(code, "src/Card.tsx", [
      at(code, "<div", [remove("p-2"), add("p-4")], "one"),
      at(code, "<div", [remove("not-there")], "two"),
      at(code, "<div", [remove("p-4"), add("p-6")], "three"),
    ]);
    expect(result.outcomes.map((o) => o.ok)).toEqual([true, false, true]);
    expect(result.code).toBe(`const A = () => <div className="shadow-sm p-6">x</div>;`);
  });

  it("says when no element is at that position", () => {
    const result = editSource(`const A = () => <div />;`, "src/Card.tsx", [{ id: "x", file: "src/Card.tsx", line: 9, column: 1, ops: [add("a")] }]);
    expect(result.outcomes[0]).toMatchObject({ ok: false, reason: expect.stringContaining("No JSX element") });
  });
});

describe("editSource: the element a change was kept for", () => {
  const kept = `const A = () => (
  <div>
    <button className="a">One</button>
    <button className="b">Two</button>
  </div>
);
`;
  // Kept on the first button; its position is from when the page was rendered.
  const keptEdit = (): SourceEdit => ({ ...at(kept, `<button className="a"`, [add("ring")]), expect: `<button className="a">` });

  it("finds it at its new line when the code moved, instead of editing what's there now", () => {
    const swapped = kept.replace(`    <button className="a">One</button>\n    <button className="b">Two</button>`, `    <button className="b">Two</button>\n    <button className="a">One</button>`);
    const result = editSource(swapped, "src/Card.tsx", [keptEdit()]);
    expect(result.outcomes[0]).toEqual({ id: "c1", ok: true });
    expect(result.code).toContain(`<button className="a ring">One`);
    expect(result.code).toContain(`<button className="b">Two`);
    // Without the look, the old way edits whatever is at that line now.
    const blind = editSource(swapped, "src/Card.tsx", [{ ...keptEdit(), expect: undefined }]);
    expect(blind.code).toContain(`<button className="b ring">Two`);
  });

  it("refuses when the element itself was edited, or is gone", () => {
    const edited = kept.replace(`className="a"`, `className="a bold"`);
    let result = editSource(edited, "src/Card.tsx", [keptEdit()]);
    expect(result.outcomes[0]).toEqual({ id: "c1", ok: false, reason: CHANGED_IN_CODE });
    expect(result.code).toBe(edited);
    const gone = `const A = () => <p className="a">One</p>;\n`;
    result = editSource(gone, "src/Card.tsx", [keptEdit()]);
    expect(result.outcomes[0]).toEqual({ id: "c1", ok: false, reason: GONE_FROM_CODE });
  });

  it("doesn't count reformatting as a change", () => {
    const reformatted = kept.replace(`<button className="a">`, `<button\n      className="a"\n    >`);
    const result = editSource(reformatted, "src/Card.tsx", [keptEdit()]);
    expect(result.outcomes[0]).toEqual({ id: "c1", ok: true });
    expect(result.code).toContain(`className="a ring"`);
  });

  it("says how each element looks now", () => {
    const { line, column } = keptEdit();
    const look = (code: string) => lookUp(code, "src/Card.tsx", [{ id: "c1", line, column, expect: `<button className="a">` }])[0];
    expect(look(kept)).toEqual({ id: "c1", status: "same", line, column, look: `<button className="a">` });
    expect(look(`\n${kept}`)).toMatchObject({ status: "moved", line: line + 1, look: `<button className="a">` });
    expect(look(kept.replace(`className="a"`, `className="a bold"`))).toMatchObject({ status: "changed", line, look: `<button className="a bold">` });
    expect(look(`const A = () => <p />;`)).toEqual({ id: "c1", status: "gone" });
    // Another button nearby isn't this one edited.
    expect(look(kept.replace(`    <button className="a">One</button>\n`, ""))).toEqual({ id: "c1", status: "gone" });
    expect(look(`const A = () => <div`)).toEqual({ id: "c1", status: "unreadable" });
    // Without a look to compare, it says how the element there looks, for the overlay to remember.
    expect(lookUp(kept, "src/Card.tsx", [{ id: "x", line, column }])[0]).toMatchObject({ status: "same", look: `<button className="a">` });
  });
});

describe("editSource: text", () => {
  it("says where shown words come from, so only ones written right there are typed over", () => {
    const code = `const A = ({ n, t }) => <><h1>\n  Hello &amp;\n  you\n</h1><h2>{t}</h2><h3>{n} items</h3><h4>{/* note */}Plain</h4><h5><Trans>Hi</Trans></h5></>;\n`;
    const from = (marker: string, text: string) => {
      const { id, line, column } = at(code, marker, []);
      return lookUp(code, "src/Card.tsx", [{ id, line, column, text }])[0].textFrom;
    };
    expect(from("<h1", "Hello & you")).toBeUndefined();
    expect(from("<h2", "Title")).toBe("expression");
    // The number isn't the word "items", which is what a change would replace.
    expect(from("<h3", "3")).toBe("expression");
    expect(from("<h3", "items")).toBeUndefined();
    expect(from("<h4", "Plain")).toBeUndefined();
    expect(from("<h4", "Changed by the app")).toBe("elsewhere");
    expect(from("<h5", "Hi")).toBe("component");
  });

  it("replaces the element's own text and keeps the surrounding whitespace", () => {
    const code = `const A = () => (\n  <h2 className="x">\n    Projects\n    <span>3</span>\n  </h2>\n);`;
    expect(edit(code, "<h2", { op: "setText", text: "Recent work" }).code).toBe(code.replace("Projects", "Recent work"));
  });

  it("wraps text JSX would read as syntax", () => {
    expect(edit(`const A = () => <p>Hi</p>;`, "<p", { op: "setText", text: "a < b & {c}" }).code).toBe(
      `const A = () => <p>{"a < b & {c}"}</p>;`,
    );
  });

  it("refuses text that comes from an expression", () => {
    const result = edit(`const A = ({ t }) => <p>{t}</p>;`, "<p", { op: "setText", text: "x" });
    expect(result.outcomes[0]).toMatchObject({ ok: false, reason: expect.stringContaining("expression") });
  });
});

describe("unifiedDiff", () => {
  it("shows changed lines with context and counts", () => {
    const before = ["a", "b", "c", "d", "e", "f", "g"].join("\n");
    const after = ["a", "b", "c", "D", "e", "f", "g"].join("\n");
    const { diff, additions, deletions } = unifiedDiff("x.tsx", before, after);
    expect(diff).toBe(["--- a/x.tsx", "+++ b/x.tsx", "@@ -2,5 +2,5 @@", " b", " c", "-d", "+D", " e", " f"].join("\n"));
    expect([additions, deletions]).toEqual([1, 1]);
  });
});

describe("createApplyService", () => {
  const setup = () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-apply-")));
    fs.mkdirSync(path.join(root, "src"));
    const code = `export const Card = () => <div className="p-2">Hi</div>;\n`;
    fs.writeFileSync(path.join(root, "src/Card.tsx"), code);
    const service = createApplyService(root);
    const read = () => fs.readFileSync(path.join(root, "src/Card.tsx"), "utf8");
    return { root, code, service, read, edit: at(code, "<div", [remove("p-2"), add("p-4")]) };
  };

  it("plans without writing, writes the plan, and undoes it", () => {
    const { code, service, read, edit } = setup();
    const plan = service.plan([edit]);
    expect(plan.files[0].diff).toContain(`+export const Card = () => <div className="p-4">Hi</div>;`);
    expect(read()).toBe(code);

    const written = service.write(plan.planId);
    expect(written).toMatchObject({ files: ["src/Card.tsx"] });
    expect(read()).toContain(`"p-4"`);

    expect(service.undo((written as { applyId: string }).applyId)).toEqual({ files: ["src/Card.tsx"] });
    expect(read()).toBe(code);
  });

  it("won't write over a file edited after the review, or undo over later edits", () => {
    const { root, service, read, edit } = setup();
    const file = path.join(root, "src/Card.tsx");
    const plan = service.plan([edit]);
    fs.appendFileSync(file, "// edited\n");
    expect(service.write(plan.planId)).toMatchObject({ error: expect.stringContaining("changed after the review") });

    const fresh = service.plan([at(read(), "<div", [add("m-1")])]);
    const written = service.write(fresh.planId) as { applyId: string };
    fs.appendFileSync(file, "// more\n");
    expect(service.undo(written.applyId)).toMatchObject({ error: expect.stringContaining("edited after applying") });
  });

  it("looks up elements without writing, and says when a file is gone", () => {
    const { root, service, code, edit } = setup();
    const res = service.handle({ action: "look", at: [{ ...edit, id: "a" }, { id: "b", file: "src/Gone.tsx", line: 1, column: 1 }, { id: "c", file: "../x.tsx", line: 1, column: 1 }] });
    expect(res).toMatchObject({ ok: true, action: "look", looks: [{ id: "a", status: "same", look: `<div className="p-2">` }, { id: "b", status: "gone" }, { id: "c", status: "unreadable" }] });
    expect(fs.readFileSync(path.join(root, "src/Card.tsx"), "utf8")).toBe(code);
  });

  it("refuses files outside the project, in node_modules or not JSX", () => {
    const { service } = setup();
    for (const file of ["../evil.tsx", "node_modules/x/a.tsx", "src/data.json"]) {
      const plan = service.plan([{ id: "x", file, line: 1, column: 1, ops: [add("a")] }]);
      expect(plan.outcomes[0]).toMatchObject({ ok: false });
      expect(plan.files).toEqual([]);
    }
  });

  it("doesn't follow symlinks out of the project, but does within it", () => {
    const { root, service, edit } = setup();
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-outside-")));
    const secret = path.join(outside, "Card.tsx");
    fs.copyFileSync(path.join(root, "src/Card.tsx"), secret);
    fs.symlinkSync(secret, path.join(root, "src/File.tsx"));
    fs.symlinkSync(outside, path.join(root, "src/folder"));
    fs.symlinkSync(path.join(outside, "None.tsx"), path.join(root, "src/Nowhere.tsx"));
    for (const file of ["src/File.tsx", "src/folder/Card.tsx", "src/folder/New.tsx", "src/Nowhere.tsx"]) {
      expect(resolveProjectFile(root, file)).toBeNull();
      expect(service.plan([{ ...edit, file }]).files).toEqual([]);
      expect(service.planDesign([{ file, before: "", after: "x" }])).toHaveProperty("error");
    }

    fs.symlinkSync(path.join(root, "src/Card.tsx"), path.join(root, "src/Same.tsx"));
    for (const file of ["src/Same.tsx", "src/new/New.tsx"]) expect(resolveProjectFile(root, file)).toBe(path.join(root, file));
    // A project that's opened through a link itself.
    const link = path.join(outside, "project");
    fs.symlinkSync(root, link);
    expect(resolveProjectFile(link, "src/Card.tsx")).toBe(path.join(link, "src/Card.tsx"));
  });
});
