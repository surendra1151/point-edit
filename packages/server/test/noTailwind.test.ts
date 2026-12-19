import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ElementSpec, PartEdit } from "@point-edit/core";
import { createApplyService, createComposeService, createEditor, elementJsx } from "../src/index";
import { usesTailwind } from "../src/code/context";

/** Twenty (Linaria), or any app styled without utility classes: classes like `w-40` do nothing there. */
const PAGE = `const Title = styled.h1\`color: red;\`;
export default function Page() {
  return (
    <main>
      <Title>Hello</Title>
      <p>Text</p>
    </main>
  );
}
`;
let root: string;
const at = (file: string) => path.join(root, file);
const write = (file: string, text: string) => fs.writeFileSync(at(file), text);
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-notw-")));
  fs.mkdirSync(at(".git"));
  fs.mkdirSync(at("src"));
  write("package.json", JSON.stringify({ dependencies: { react: "19", "@linaria/react": "6" } }));
  write("src/Page.tsx", PAGE);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const services = () => {
  const apply = createApplyService(root);
  const compose = createComposeService(root, { apiKey: "" }, apply);
  return { compose, editor: createEditor({ root, apply, compose }) };
};
const title = { file: "src/Page.tsx", line: 5, column: 7 };
const free = { classes: "absolute top-6 left-8", relative: true };
const refused = { ok: false, error: expect.stringContaining("doesn't use Tailwind") };

describe("a project without Tailwind", () => {
  it("is told apart from one with it", () => {
    expect(usesTailwind(root)).toBe(false);
    write("index.html", '<script src="https://cdn.tailwindcss.com"></script>');
    expect(usesTailwind(root)).toBe(true);
    write("index.html", "");
    write("package.json", JSON.stringify({ devDependencies: { "@tailwindcss/vite": "4" } }));
    expect(usesTailwind(root)).toBe(true);
  });

  it("refuses dragged sizes and free positions rather than write classes that do nothing", async () => {
    const { compose, editor } = services();
    const edit: PartEdit = { do: "size", add: ["w-40"], remove: [] };
    expect(await editor.handle({ action: "part", target: title, tag: "h1", edit })).toMatchObject(refused);
    const element: ElementSpec = { kind: "button" };
    expect(await compose.handle({ action: "element", element, target: title, position: "after", free })).toMatchObject(refused);
    const source = { file: "src/Page.tsx", line: 6, column: 7 };
    expect(await compose.handle({ action: "move", source, target: title, position: "before", free })).toMatchObject(refused);
    expect(fs.readFileSync(at("src/Page.tsx"), "utf8")).toBe(PAGE);
  });

  it("adds elements without our default classes", async () => {
    const plan = await services().compose.handle({ action: "element", element: { kind: "button" }, target: title, position: "after" });
    if (!plan.ok || plan.action !== "plan") throw new Error(JSON.stringify(plan));
    expect(plan.files[0].diff).toContain('+      <button type="button">New button</button>');
  });

  it("styles a blank component so you can see it", async () => {
    const made = await services().compose.handle({ action: "blank", name: "Promo" });
    if (!made.ok || made.action !== "blank") throw new Error(JSON.stringify(made));
    expect(made.draft.code).toContain("minHeight: 160");
    expect(made.draft.code).not.toContain("className");
  });
});

it("doesn't copy class names a build made up", () => {
  const classes = (className: string) => /className="([^"]*)"/.exec(elementJsx({ kind: "text", className }))?.[1];
  expect(classes("s1heixcv btn css-1x2y3z sc-bdVaJa _card_1a2b3_5")).toBe("btn");
  expect(classes("button1 text-sm rounded-2xl h-10 col2 max-w-[120px]")).toBe("button1 text-sm rounded-2xl h-10 col2 max-w-[120px]");
  expect(classes("s1heixcv")).toBeUndefined();
});
