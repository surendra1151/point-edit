import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { readScreens } from "../src/design/screens";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

const REPO = path.resolve(import.meta.dirname, "../../..");
function app(files: Record<string, string>, version = "4.1.0", dependencies: Record<string, string> = { tailwindcss: "x" }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-screens-")));
  roots.push(root);
  const theme = fs.readFileSync(path.join(REPO, "node_modules/tailwindcss/theme.css"), "utf8");
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ dependencies }),
    "node_modules/tailwindcss/package.json": JSON.stringify({ name: "tailwindcss", version }),
    ...(version.startsWith("4") && { "node_modules/tailwindcss/theme.css": theme }),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return readScreens(root);
}
const standard = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };

it("reads Tailwind 4's own widths, and the app's", () => {
  expect(app({ "src/a.css": '@import "tailwindcss";' })).toMatchObject({ names: standard });
  expect(app({ "src/a.css": '@import "tailwindcss";\n@theme { --breakpoint-md: 50rem; --breakpoint-tab: 700px; }' }).names).toEqual({ ...standard, md: 800, tab: 700 });
  expect(app({ "src/a.css": '@import "tailwindcss";\n@theme { --breakpoint-*: initial; --breakpoint-desk: 1100px; }' }).names).toEqual({ desk: 1100 });
});

it("reads a config, Tailwind 3's or one that 4 still uses", () => {
  const css = { "src/a.css": "@tailwind utilities;" };
  const config = (theme: string) => ({ ...css, "tailwind.config.js": `export default { content: [], theme: ${theme} };` });
  expect(app(css, "3.4.17")).toMatchObject({ names: standard });
  expect(app(config("{ extend: { screens: { tab: '45rem' } } }"), "3.4.17")).toMatchObject({ names: { ...standard, tab: 720 } });
  expect(app(config("{ screens: { md: '800px' } }"), "3.4.17").names).toEqual({ md: 800 });
  expect(app({ "src/a.css": '@import "tailwindcss";\n@config "../tw.js";', "tw.js": "module.exports = { theme: { extend: { screens: { md: '800px' } } } }" }).names.md).toBe(800);
  // Another thing's `screens` isn't the app's.
  expect(app(config("{ container: { screens: { md: '1px' } } }"), "3.4.17")).toMatchObject({ names: standard });
});

it("reads the steps for spacing and text", () => {
  const four = app({ "src/a.css": '@import "tailwindcss";\n@theme { --spacing: 5px; --spacing-gutter: 1.5rem; --text-hero: 72px; --text-hero--line-height: 1; --text-fluid: clamp(1rem, 4vw, 3rem); --text-9xl: initial; }' });
  expect(four.spacing).toContainEqual(["4", 20]);
  expect(four.spacing).toContainEqual(["gutter", 24]);
  expect(four.text).toContainEqual(["lg", 18]);
  expect(four.text).toContainEqual(["hero", 72]);
  // Its size depends on the screen, so it comes last.
  expect(four.text!.at(-1)).toEqual(["fluid", null]);
  expect(four.text!.map(([n]) => n)).not.toContain("9xl");
  expect(four.old).toBeUndefined();

  const css = { "src/a.css": "@tailwind utilities;" };
  const three = (theme: string) => app({ ...css, "tailwind.config.js": `export default { theme: ${theme} };` }, "3.4.17");
  expect(three("{ extend: { spacing: { 18: '4.5rem' }, fontSize: { hero: ['4rem', { lineHeight: '1' }] } } }")).toMatchObject({ old: true, spacing: expect.arrayContaining([["4", 16], ["18", 72]]), text: expect.arrayContaining([["lg", 18], ["hero", 64]]) });
  expect(three("{ fontSize: { small: '13px' } }").text).toEqual([["small", 13]]);
  // Worked out in code: left out, and the widths still count.
  const odd = three("{ fontSize: sizes, spacing: { a: '1px' } }");
  expect(odd.text).toBeUndefined();
  expect(odd.spacing).toEqual([["a", 1]]);
  expect(odd.why).toBeUndefined();
});

it("says why when it can't be sure", () => {
  const css = { "src/a.css": "@tailwind utilities;" };
  expect(app({ ...css, "tailwind.config.js": "import s from './s'; export default { theme: { screens: s } };" }, "3.4.17").why).toMatch(/worked out in code/);
  expect(app({ ...css, "tailwind.config.js": "export default { theme: { screens: { md: { max: '700px' } } } };" }, "3.4.17").why).toMatch(/worked out in code/);
  expect(app({ ...css, "tailwind.config.js": "export default { presets: [require('./p')] };" }, "3.4.17").why).toMatch(/worked out in code/);
  expect(app(css, "3.1.0").why).toMatch(/3\.2/);
  expect(app({ "src/a.css": '@import "tailwindcss" prefix(tw);' }).why).toMatch(/tw:/);
  expect(app({}, "4.1.0", { react: "19" }).why).toMatch(/doesn't use Tailwind/);
});
