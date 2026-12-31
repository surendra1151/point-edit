import { describe, expect, it } from "vitest";
import { asDropdown, withoutHiding } from "@point-edit/core";
import { createEditor } from "../src/editor.js";
import { elementJsx } from "../src/compose/elements.js";
import { ownPart } from "../src/compose/ownPart.js";
import { page, project } from "./project.js";

/** Dropdowns: adding one, and changing what it lets people pick. */

const flat = (code: string) => code.replace(/\s+/g, " ").replace(/> </g, "><");
function app(body: string, head = "") {
  const p = project({ "src/A.tsx": page(body, head) });
  const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
  const target = () => p.at("<select");
  const read = async () => {
    const r = await editor.handle({ action: "settings", target: target() });
    if (!r.ok || r.action !== "settings") throw new Error(r.ok ? r.action : r.error);
    return r.options;
  };
  const change = async (options: { from?: number; text: string }[], now?: string[]) => {
    const seen = now ?? ((await read()) as string[]);
    const r = await editor.handle({ action: "part", target: target(), edit: { do: "options", now: seen, options } });
    return r.ok ? flat(p.read("src/A.tsx")) : r.error;
  };
  return { ...p, read, change };
}
const keep = (...from: number[]) => (texts: string[]) => from.map((i) => ({ from: i, text: texts[i] }));

describe("a new dropdown", () => {
  it("has options, or the ones it was asked for", () => {
    expect(elementJsx({ kind: "select" })).toMatch(/^<select aria-label="New dropdown" className="[^"]+"><option>First option<\/option><option>Second option<\/option><option>Third option<\/option><\/select>$/);
    expect(elementJsx({ kind: "select", className: "", text: "Red\n R&D \n\n<b>{x}" })).toBe('<select aria-label="New dropdown"><option>Red</option><option>{"R&D"}</option><option>bx</option></select>');
  });
  it("takes a field's look, without the room for its icon", () => {
    expect(asDropdown("w-80 rounded-lg border pl-9 pr-3 py-1.5 placeholder:text-slate-400 file:h-7")).toBe("w-80 rounded-lg border px-3 py-1.5");
    expect(asDropdown("w-full px-3 py-2")).toBe("w-full px-3 py-2");
  });
  it("shows on every screen, also when what it looks like doesn't", () => {
    expect(withoutHiding("hidden w-80 border sm:block")).toBe("w-80 border");
    expect(withoutHiding("rounded-lg px-5 max-md:hidden hover:underline")).toBe("rounded-lg px-5 hover:underline");
    expect(withoutHiding("hidden items-center sm:flex")).toBe("items-center sm:flex");
    expect(withoutHiding("overflow-hidden md:block")).toBe("overflow-hidden md:block");
  });
  it("is the project's own when that takes options, and never one made of other parts", () => {
    const own = (code: string) => ownPart(project({ "src/Select.tsx": code, "src/A.tsx": page("<p>Hi</p>") }).root, "select", "src/A.tsx", "One\nTwo");
    expect(own(`export default function Select({ children, ...props }) {\n  return <select className="mine" {...props}>{children}</select>;\n}\n`)?.jsx[0]).toBe('<Select aria-label="New dropdown"><option>One</option><option>Two</option></Select>');
    // An option of its own in the same file makes no difference.
    expect(own(`export function Select(props) {\n  return <select {...props} />;\n}\nexport function SelectOption(props) {\n  return <option {...props} />;\n}\n`)?.name).toBe("Select");
    expect(own(`export default function Select({ items }) {\n  return <div role="listbox">{items}</div>;\n}\n`)).toBeNull();
  });
});

describe("the options of a dropdown", () => {
  const SIZES = '<select aria-label="Size">\n        <option>Small</option>\n        <option>Large</option>\n      </select>';
  it("are read, and can be renamed, moved, added and deleted", async () => {
    const p = app(SIZES);
    expect(await p.read()).toEqual(["Small", "Large"]);
    expect(await p.change([{ from: 0, text: "Tiny" }, { from: 1, text: "Large" }])).toContain("<option>Tiny</option><option>Large</option></select>");
    expect(await p.change([...keep(1, 0)(["Tiny", "Large"]), { text: "R&D <3" }])).toContain('<option>Large</option><option>Tiny</option><option>{"R&D <3"}</option></select>');
    expect(await p.read()).toEqual(["Large", "Tiny", "R&D <3"]);
    expect(await p.change([{ from: 2, text: "R&D <3" }])).toContain('<select aria-label="Size"><option>{"R&D <3"}</option></select>');
    expect(await p.change([])).toMatch(/at least one/);
    expect(await p.change([{ from: 0, text: " " }])).toMatch(/needs some text/);
  });
  it("keep their values, and what it starts on goes along", async () => {
    const p = app('<select aria-label="Size" defaultValue="Large"><option value="">Pick one</option><option value="s">Small</option><option value="Large" disabled>Large</option></select>');
    expect(await p.change([{ from: 0, text: "Pick one" }, { from: 1, text: "Tiny" }, { from: 2, text: "Huge" }, { text: "Extra big" }])).toContain(
      '<select aria-label="Size" defaultValue="Huge"><option value="">Pick one</option><option value="s">Tiny</option><option value="Huge" disabled>Huge</option><option value="extra-big">Extra big</option></select>',
    );
    expect(await p.change(keep(0, 1)(["Pick one", "Tiny"]))).toContain('<select aria-label="Size"><option value="">');
  });
  it("aren't written over what changed meanwhile", async () => {
    expect(await app(SIZES).change([{ from: 0, text: "Tiny" }], ["Small"])).toMatch(/changed since/);
  });
  it("says why when code works them out", async () => {
    expect(await app('<select aria-label="Size">{["a", "b"].map((o) => <option key={o}>{o}</option>)}</select>').read()).toEqual({ why: expect.stringMatching(/worked out in code/) });
    expect(await app('<select aria-label="Size"><optgroup label="A"><option>One</option></optgroup></select>').read()).toEqual({ why: expect.stringMatching(/groups/) });
  });
});
