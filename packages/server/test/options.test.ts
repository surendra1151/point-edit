import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplyService, suggestCodeChange } from "../src/index";
import { acceptedOptions, optionCheck, readOptionChange, usesOf, wantedText } from "../src/code/options";

const require = createRequire(import.meta.url);
const CODE = `import { Button, Card } from "acme-kit";
export function Invite({ busy, ...rest }: { busy: boolean }) {
  return (
    <Card.Root>
      <Button tone="loud" disabled={busy} onClick={() => {}} {...rest}>Send</Button>
      <Button tone="calm">Cancel</Button>
    </Card.Root>
  );
}
`;
const APP: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { react: "19", "acme-kit": "1" } }),
  "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "preserve", strict: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", types: [] }, include: ["src"] }),
  "src/Invite.tsx": CODE,
  "src/Other.tsx": `import { Button } from "acme-kit";\nexport const Other = () => <p><Button pad="md" onClick={() => {}}>x</Button><Button pad="md">y</Button></p>;`,
  "node_modules/acme-kit/package.json": JSON.stringify({ name: "acme-kit", types: "index.d.ts" }),
  "node_modules/acme-kit/index.d.ts": `declare global { namespace JSX { interface Element { type: string } interface ElementChildrenAttribute { children: {} } interface IntrinsicElements { p: { children?: unknown } } } }
export interface ButtonProps { tone?: "loud" | "calm";
  /** Padding, a step of the theme */
  pad?: "sm" | "md" | (string & {}) | number | { [screen: string]: string };
  /** @deprecated use pad */
  padding?: string;
  sx?: { [property: string]: string | number };
  scrollPadding?: string; loading?: boolean; disabled?: boolean; onClick?(): void; children?: unknown }
export declare function Button(p: ButtonProps): JSX.Element;
export declare namespace Card { function Root(p: { children?: unknown }): JSX.Element }`,
};
const spot = { file: "src/Invite.tsx", line: 5, column: 7 };
const options = { tag: "Button", styles: [{ property: "padding", value: "16px", from: "4px", to: "16px", same: ["--acme-space-md"] }] };
const reply = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
const APPROVE = { verdict: "approve", issues: [] };
const edit = (search: string, replace: string) => ({ summary: "Roomier", edits: [{ search, replace }] });
const sent = (mock: ReturnType<typeof vi.fn>, call: number) =>
  (JSON.parse(String((mock.mock.calls[call] as [string, RequestInit])[1].body)).messages as { content: string }[]).map((m) => m.content);

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-options-")));
  for (const [file, code] of Object.entries(APP)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), code);
  }
  fs.symlinkSync(path.dirname(require.resolve("typescript/package.json")), path.join(root, "node_modules/typescript"), "dir");
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("a style change to a library's component", () => {
  it("lists the options that fit, from the library's types, closest first", () => {
    const list = acceptedOptions(root, path.join(root, spot.file), CODE, spot, ["padding"]);
    expect(list[0]).toBe('pad: "sm" | "md" | any number | any text — Padding, a step of the theme');
    expect(list.some((o) => o.startsWith("sx: "))).toBe(true);
    // On the tag already, so it may matter; what it does and what's outdated doesn't.
    expect(list.some((o) => o.startsWith("tone: "))).toBe(true);
    expect(list.filter((o) => /^(?:onClick|padding|children|loading)/.test(o))).toEqual([]);
  });

  it("shows how the project sets the same component elsewhere, without what it does", () => {
    expect(usesOf(root, "Button", spot)).toEqual(['<Button pad="md">', '<Button tone="calm">']);
  });

  it.each([
    ["an added option", '<Button tone="loud"', '<Button pad="md" tone="loud"', ""],
    ["another choice of a look", 'tone="loud"', 'tone="calm"', ""],
    ["another line", ">Cancel<", ">Stop<", "outside the opening <Button> tag"],
    ["its words", ">Send<", ">Go<", "outside the opening <Button> tag"],
    ["an attribute taken away", ' tone="loud"', "", "`tone` was removed"],
    ["a value from the code", "disabled={busy}", "disabled={false}", "`disabled` is worked out in code"],
    ["what it does", "onClick={() => {}}", "onClick={() => alert(1)}", "`onClick` is worked out in code"],
    ["a new handler", 'tone="loud"', 'tone="loud" onFocus={() => {}}', "isn't about the look"],
    ["the spread", " {...rest}", "", "{...spread}"],
    ["another component", '<Button tone="loud" disabled={busy} onClick={() => {}} {...rest}>Send</Button>', '<button>Send</button>', "must stay where it is"],
  ])("allows only the look in its own tag: %s", (_, from, to, problem) => {
    const after = CODE.replace(from, to);
    expect(after).not.toBe(CODE);
    const { status, problems } = optionCheck(CODE, after, spot, "Button");
    expect(status).toBe(problem ? "fail" : "pass");
    expect(problems.join("\n")).toContain(problem);
  });

  it("reads only what a page may send", () => {
    expect(readOptionChange({ tag: "Button onClick", styles: options.styles })).toBeUndefined();
    expect(readOptionChange({ tag: "Button", styles: [{ property: "padding; x", value: "1px" }] })).toBeUndefined();
    expect(readOptionChange({ tag: "Menu.Item", styles: options.styles })).toMatchObject({ tag: "Menu.Item" });
    expect(wantedText(options)).toBe("Give this <Button> exactly this look, and change nothing else:\n- padding: from 4px to 16px. In this app's theme, --acme-space-md comes to 16px too");
    // One that stays isn't a change to make.
    expect(wantedText({ ...options, styles: [{ property: "font-weight", value: "bold", from: "700", to: "700" }] })).toContain("- font-weight: bold, as it is now (which is 700)");
  });

  it("asks with the options and the measured values, and sends back a change outside the tag before anything else is checked", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(edit(">Cancel<", ' pad="md">Cancel<')))
      .mockResolvedValueOnce(reply(edit('<Button tone="loud"', '<Button tone="loud" pad={true}')))
      .mockResolvedValueOnce(reply(edit('<Button tone="loud"', '<Button tone="loud" pad="md"')))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, { request: "Roomier", ...spot, options }, { apiKey: "test-key", model: "test-model" }, createApplyService(root));
    expect(result).toMatchObject({ ok: true, attempts: 3 });
    if (!result.ok) return;
    expect(result.checks[0]).toMatchObject({ id: "options", status: "pass" });
    expect(result.files[0].diff).toContain('+      <Button tone="loud" pad="md" disabled={busy}');
    const [rules, asked] = sent(fetchMock, 0);
    expect(rules).toContain("Change only attributes in that one opening tag");
    expect(asked).toContain("- padding: from 4px to 16px. In this app's theme, --acme-space-md");
    expect(asked).toContain('- pad: "sm" | "md"');
    expect(asked).not.toContain("components_to_reuse");
    expect(sent(fetchMock, 1).at(-1)).toContain("outside the opening <Button> tag");
    expect(sent(fetchMock, 2).at(-1)).toContain("not assignable");
    // The reviewer judges by the same rules.
    expect(sent(fetchMock, 3).join("\n")).toContain("Change only attributes in that one opening tag");
  });

  it("says what the page showed when it's asked again", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(edit('tone="loud"', 'tone="loud" pad="md"'))).mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const tried = { diff: '+ pad="sm"', showed: ["padding is 8px, not 16px"] };
    await suggestCodeChange(root, { request: "Roomier", ...spot, options: { ...options, tried } }, { apiKey: "test-key", model: "test-model" }, createApplyService(root));
    expect(sent(fetchMock, 0)[1]).toContain('+ pad="sm"\nMeasured afterwards:\n- padding is 8px, not 16px');
  });

  it("passes the reviewer's findings on instead of asking again: the page shows whether it came out right", async () => {
    const objection = { verdict: "revise", issues: [{ severity: "error", message: "The border keeps its own color." }] };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(edit('tone="loud"', 'tone="loud" pad="md"'))).mockResolvedValueOnce(reply(objection));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, { request: "Roomier", ...spot, options }, { apiKey: "test-key", model: "test-model" }, createApplyService(root));
    expect(result).toMatchObject({ ok: true, attempts: 1, review: { verdict: "revise", issues: [{ severity: "warning", message: "The border keeps its own color." }] } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("offers the change when no review came back, and says so", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(edit('tone="loud"', 'tone="loud" pad="md"'))).mockImplementation(async () => new Response("{}", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, { request: "Roomier", ...spot, options }, { apiKey: "test-key", model: "test-model" }, createApplyService(root));
    expect(result).toMatchObject({ ok: true, attempts: 1, review: { verdict: "unavailable" } });
  });

  it("asks nothing when the component isn't there any more", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, { request: "Roomier", ...spot, line: 4, options }, { apiKey: "test-key", model: "test-model" }, createApplyService(root));
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("isn't on line 4") });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
