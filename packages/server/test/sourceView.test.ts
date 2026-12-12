import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readSourceView } from "../src/index";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-source-"));
fs.mkdirSync(path.join(root, "src"));
fs.writeFileSync(
  path.join(root, "src/Card.tsx"),
  [
    'import { cn } from "./cn";', // 1
    "", // 2
    "/** A card. */", // 3
    "export function Card({ title }: { title: string }) {", // 4
    "  return (", // 5
    '    <article className="p-4">', // 6
    "      <h3>{title}</h3>", // 7
    "      <p>", // 8
    "        Body", // 9
    "      </p>", // 10
    "    </article>", // 11
    "  );", // 12
    "}", // 13
    "", // 14
    "export const Other = () => <div />;", // 15
  ].join("\n"),
);
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("readSourceView", () => {
  it("returns the whole component with the element's lines marked", () => {
    const view = readSourceView(root, { file: "src/Card.tsx", line: 8, column: 7 });
    expect(view).toMatchObject({ ok: true, start: 4, element: { start: 8, end: 10 } });
    expect(view.ok && view.lines[0]).toBe("export function Card({ title }: { title: string }) {");
    expect(view.ok && view.lines.at(-1)).toBe("}");
  });

  it("falls back to a window around the line when the element moved", () => {
    const view = readSourceView(root, { file: "src/Card.tsx", line: 9, column: 3 });
    expect(view).toMatchObject({ ok: true, partial: true, element: { start: 9, end: 9 } });
  });

  it("refuses files outside the project", () => {
    expect(readSourceView(root, { file: "../etc/passwd.tsx", line: 1, column: 1 }).ok).toBe(false);
    expect(readSourceView(root, { file: "src/missing.tsx", line: 1, column: 1 }).ok).toBe(false);
  });
});
