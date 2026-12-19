import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApplyService, createComposeService } from "../src/index";
import { createFinder, names, rendersOf } from "../src/compose/users";

/** A tab that only renders other components: nothing on the page carries its file. */
const TAB = `import { Panel } from "@/ui/Panel";
import { Look } from "~/settings/Look";

export const Tab = () => (
  <Panel>
    <Look />
  </Panel>
);
`;
let root: string;
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-users-")));
  write("package.json", JSON.stringify({ dependencies: { react: "19" } }));
  write("src/ui/Panel.tsx", "export const Panel = ({ children }) => <section>{children}</section>;\n");
  write("src/settings/Look.tsx", "export const Look = () => <div>Look</div>;\n");
  write("src/settings/Tab.tsx", TAB);
  write("src/settings/__tests__/Look.tsx", 'import { Look } from "../Look";\nexport const T = () => <Look />;\n');
  write("src/settings/Look.stories.tsx", 'import { Look } from "./Look";\nexport const S = () => <Look />;\n');
  write("src/other/Use.tsx", 'import { Look } from "./Look";\nexport const U = () => <><Look /><LookAlike /></>;\n');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const look = { file: "src/settings/Look.tsx", name: "Look" };
const add = () =>
  createComposeService(root, { apiKey: "" }, createApplyService(root)).handle({
    action: "element",
    element: { kind: "text" },
    // What the page can tell: it's inside Panel's element, but Panel only passes it through.
    target: { file: look.file, line: 1, column: 27, component: "Look", usage: [{ file: "src/ui/Panel.tsx", nth: 0 }] },
    position: "after",
  });

describe("a component whose parent has no HTML of its own", () => {
  it("is found where the app renders it, not in tests, stories or a component of the same name", () => {
    expect(rendersOf(root, look)).toEqual(["src/settings/Tab.tsx"]);
  });

  it("gets its neighbour there", async () => {
    const plan = await add();
    if (!plan.ok || plan.action !== "plan") throw new Error(JSON.stringify(plan));
    expect(plan.file).toBe("src/settings/Tab.tsx");
    expect(plan.files[0].diff).toMatch(/ {5}<Look \/>\n\+ {4}<p>/);
  });

  it("isn't guessed when it's used in more than one place", async () => {
    write("src/settings/Tab.tsx", TAB.replace("<Look />", "<Look />\n    <Look />"));
    expect(await add()).toMatchObject({ ok: false, error: expect.stringContaining("used in 2 places") });
  });
});

describe("createFinder", () => {
  it("finds the same file as asking about each in turn", () => {
    const files = ["src/ui/Panel.tsx", "src/Panel.tsx", "src/ui/index.ts", "lib/ui/Panel/index.tsx", "src/settings/Look.tsx", "index.tsx", "packages/x/src/Card.tsx"];
    const specs = ["./Panel", "../Panel", "./ui", "./ui/index", "@/ui/Panel", "~/settings/Look", "ui/Panel", "Panel", "src/Card", "x/src/Card.tsx", "/src/Panel.tsx", "react", "@/nope", "./Look?raw", "@/ui", "..", "."];
    const find = createFinder(files);
    for (const from of ["src/App.tsx", "src/settings/Tab.tsx", "main.tsx"])
      for (const spec of specs) expect([spec, from, find(spec, from)]).toEqual([spec, from, files.find((f) => names(spec, from, f))]);
  });
});
