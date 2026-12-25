import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gatherCodeContext } from "../src/code/context";
import { createGuide } from "../src/code/guide";
import { pickComponents, readUi } from "../src/compose/brief";
import { projectComponents } from "../src/compose/catalog";
import { sharedPackages, sharedStyles } from "../src/design/shared";
import { readAppTheme } from "../src/design/theme";
import { classCandidates, compilePage, compileUtilities } from "../src/tailwind";

/** An app beside a package with the team's parts, installed as pnpm does: only what the app lists, as links. */
const REPO: Record<string, string> = {
  "pnpm-workspace.yaml": `packages: ["apps/*", "packages/*"]`,
  "apps/web/package.json": JSON.stringify({ dependencies: { react: "19", "@acme/ui": "workspace:*", "far-ui": "1", "out-ui": "1" }, devDependencies: { tailwindcss: "4", "@tailwindcss/vite": "4" } }),
  "apps/web/src/index.css": `@import "tailwindcss";\n@import "@acme/ui/tokens.css";`,
  "apps/web/src/App.tsx": `import { Home } from "./Home";\nexport default function App() { return <Home id="1" />; }`,
  "apps/web/src/Home.tsx": `import { Button, Card, CardTitle } from "@acme/ui";\nexport function Home({ id }: { id: string }) { return <div>{id}<Card><CardTitle>Plan</CardTitle><Button tone="loud">Go</Button></Card><button className="px-1 text-xs">more</button></div>; }`,
  "packages/ui/package.json": JSON.stringify({ name: "@acme/ui", exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" }, "./tokens.css": "./src/tokens.css" } }),
  "packages/ui/src/tokens.css": `:root { --brand: #ff0066; }\n@theme { --color-brand: #ff0066; }`,
  "packages/ui/src/index.ts": `export * from "./button.js";\nexport { Card, CardTitle } from "./card.js";\nexport * from "./dialog.js";\nexport type { Props } from "./button.js";`,
  "packages/ui/src/button.tsx": `const styles = cva("rounded", { variants: { tone: { loud: "a", calm: "b" } } });\nexport const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, tone, ...props }, ref) => <button ref={ref} className={styles({ tone })} {...props} />);`,
  "packages/ui/src/card.tsx": `export function Card({ children }: { children: React.ReactNode }) { return <div>{children}</div>; }\nexport function CardTitle({ children }: { children: string }) { return <h3>{children}</h3>; }\nexport function CardSecret({ children }: { children: string }) { return <p>{children}</p>; }`,
  "packages/ui/src/dialog.tsx": `import * as Primitive from "x";\nexport const Dialog = Primitive.Root;\nexport function DialogContent({ children }: { children: string }) { return <div>{children}</div>; }`,
  "store/far-ui/node_modules/far-ui/package.json": JSON.stringify({ name: "far-ui" }),
  "store/far-ui/node_modules/far-ui/src/index.tsx": `export function Far({ a }: { a: string }) { return <p>{a}</p>; }`,
};
let home: string;
let root: string;
const write = (file: string, code: string) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), code);
};
const link = (target: string, at: string) => {
  fs.mkdirSync(path.dirname(path.join(home, at)), { recursive: true });
  fs.symlinkSync(path.isAbsolute(target) ? target : path.join(home, target), path.join(home, at));
};
let outside: string;
beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-mono-")));
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-outside-")));
  for (const [file, code] of Object.entries(REPO)) write(file, code);
  root = path.join(home, "apps/web");
  link("packages/ui", "apps/web/node_modules/@acme/ui");
  link("store/far-ui/node_modules/far-ui", "apps/web/node_modules/far-ui");
  fs.writeFileSync(path.join(outside, "index.tsx"), `export function Out({ a }: { a: string }) { return <p>{a}</p>; }`);
  link(outside, "apps/web/node_modules/out-ui");
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});
const picked = (topic: string) => pickComponents(projectComponents(root, "src/New.tsx", 300), readUi(root), topic);

describe("parts from a shared package", () => {
  it("are offered with their import, their choices and a real use, those that belong together as one", () => {
    const rows = picked("a plan overview");
    expect(rows.find((r) => r.startsWith("Button("))).toBe(`Button({ className, tone, ...props }) — import { Button } from "@acme/ui";\n  tone: loud | calm\n  used in this project as: <Button tone="loud">`);
    expect(rows.find((r) => r.startsWith("Card("))).toMatch(/import \{ Card, CardTitle \} from "@acme\/ui";\n {2}used in this project as: <Card><CardTitle>Plan<\/CardTitle>/);
    expect(rows.find((r) => r.startsWith("Dialog("))).toContain(`import { DialogContent, Dialog } from "@acme/ui"`.replace("DialogContent, Dialog", "Dialog, DialogContent"));
    expect(rows.join("\n")).not.toMatch(/CardSecret|Props \}|App\(/);
  });
  it("come only from the same workspace, never from a downloaded or outside package", () => {
    expect(sharedPackages(root).map((p) => p.name)).toEqual(["@acme/ui"]);
    expect(projectComponents(root, "src/New.tsx").join("\n")).not.toMatch(/Far|Out/);
    fs.rmSync(path.join(home, "pnpm-workspace.yaml"));
    expect(sharedPackages(root)).toEqual([]);
  });
  it("are found through npm and Yarn workspaces, and by the path a package gives each file", () => {
    fs.rmSync(path.join(home, "pnpm-workspace.yaml"));
    write("package.json", JSON.stringify({ workspaces: ["apps/*", "packages/*"] }));
    fs.rmSync(path.join(root, "node_modules"), { recursive: true });
    link("packages/ui", "node_modules/@acme/ui");
    write("packages/ui/package.json", JSON.stringify({ name: "@acme/ui", exports: { "./*": "./src/*.tsx" } }));
    const lines = projectComponents(root, "src/New.tsx");
    expect(lines).toContainEqual(expect.stringContaining(`import { Card } from "@acme/ui/card";`));
    expect(lines).toContainEqual(expect.stringContaining(`import { Dialog } from "@acme/ui/dialog";`));
  });
  it("speak for an element the app rarely writes out itself", () => {
    write("apps/web/src/Other.tsx", `import { Button } from "@acme/ui";\nexport function Other({ a }: { a: string }) { return <p>{a}<Button tone="calm">x</Button></p>; }`);
    expect(readUi(root).controls.has("button")).toBe(false);
  });
});

describe("the project's own part for a pattern", () => {
  const advice = (catalog?: () => string[]) => gatherCodeContext(root, path.join(root, "src/New.tsx"), "a dialog to confirm", true, catalog);
  it("is advised instead of the general way", () => {
    const own = advice(() => projectComponents(root, "src/New.tsx", 300));
    expect(own.own).toBe("Dialog");
    expect(own.text).toContain(`use the project's Dialog (import { Dialog } from "@acme/ui";)`);
    expect(own.text).not.toContain("showModal");
  });
  it("leaves the general way when there is none", () => {
    expect(advice(() => []).text).toContain("showModal");
    expect(advice().text).toContain("showModal");
  });
});

describe("shared styles", () => {
  it("give the builder and the color check the team's variables", async () => {
    expect(sharedStyles(root).map((f) => path.relative(home, f))).toEqual(["packages/ui/src/tokens.css"]);
    const { check } = await createGuide(root)();
    expect(check("src/New.tsx", `export default function New() { return <p style={{ color: "#ff0066" }}>x</p>; }`).problems).toEqual([expect.stringMatching(/var\(--(?:color-)?brand\)|token "brand"/)]);
  });
  it("aren't offered for editing as the app's own", () => {
    const theme = readAppTheme(root);
    expect(theme.own.size).toBe(0);
    expect([...theme.defined, ...theme.variables, ...theme.files].map(String).join()).not.toContain("packages/ui");
    expect(readAppTheme(root, true).own.has("--color-brand")).toBe(true);
  });
});

describe("Tailwind installed by pnpm", () => {
  const real = path.resolve(import.meta.dirname, "../../../node_modules");
  beforeEach(() => {
    link(path.join(real, "tailwindcss"), "apps/web/node_modules/tailwindcss");
    write("store/vite/node_modules/@tailwindcss/vite/package.json", "{}");
    link(path.join(real, "@tailwindcss/node"), "store/vite/node_modules/@tailwindcss/node");
  });
  it("is found through the plugin the project lists", async () => {
    expect(await compileUtilities(["p-4"], root)).toBeNull();
    link("store/vite/node_modules/@tailwindcss/vite", "apps/web/node_modules/@tailwindcss/vite");
    const css = (await compileUtilities(["shadow-xl", "bg-brand"], root))!;
    expect(css).toContain(".shadow-xl");
    expect(css).toMatch(/\.bg-brand\s*\{/);
    const page = (await compilePage(classCandidates(`"w-[900px]"`), root))!;
    expect(page).toContain("900px");
    expect(page).toContain("--brand: #ff0066");
  });
});
