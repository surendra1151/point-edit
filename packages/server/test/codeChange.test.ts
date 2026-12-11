import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkSyntax, createApplyService, suggestCodeChange } from "../src/index";

const BEFORE = `export default function Welcome() {
  return <button type="button">New project</button>;
}
`;
const AFTER = `import { useState } from "react";

export default function Welcome() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>New project</button>
      {open && <ul role="menu"><li role="menuitem">Blank</li></ul>}
    </div>
  );
}
`;

const reply = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
const request = { request: "make it a dropdown", file: "src/Welcome.tsx", line: 2, column: 10, component: "Welcome" };
const config = { apiKey: "test-key", model: "test-model" };

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-code-")));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/Welcome.tsx"), BEFORE);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("suggestCodeChange", () => {
  it("turns the AI's file into a plan that is written only on confirm, and can be undone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValueOnce(reply({ summary: "New project is a dropdown", code: AFTER })),
    );
    const apply = createApplyService(root);
    const result = await suggestCodeChange(root, request, config, apply);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary).toBe("New project is a dropdown");
    expect(result.files[0].diff).toContain("+  const [open, setOpen] = useState(false);");
    expect(fs.readFileSync(path.join(root, "src/Welcome.tsx"), "utf8")).toBe(BEFORE);

    const written = apply.write(result.planId);
    expect("applyId" in written).toBe(true);
    expect(fs.readFileSync(path.join(root, "src/Welcome.tsx"), "utf8")).toBe(AFTER);
    if ("applyId" in written) apply.undo(written.applyId);
    expect(fs.readFileSync(path.join(root, "src/Welcome.tsx"), "utf8")).toBe(BEFORE);
  });

  it("asks once more when the code doesn't parse, and changes nothing if it still doesn't", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ summary: "x", code: "export default function ( {" }))
      .mockResolvedValueOnce(reply({ summary: "x", code: "const x = <div" }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await suggestCodeChange(root, request, config, createApplyService(root));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("didn't compile") });
  });

  it("refuses files outside the project and works only with a key", async () => {
    const apply = createApplyService(root);
    expect(await suggestCodeChange(root, { ...request, file: "../etc/x.tsx" }, config, apply)).toMatchObject({ ok: false });
    expect(await suggestCodeChange(root, request, {}, apply)).toMatchObject({
      ok: false,
      error: expect.stringContaining("API key"),
    });
  });
});

describe("checkSyntax", () => {
  it("accepts TSX and reports broken code", () => {
    expect(checkSyntax(AFTER, "a.tsx")).toBeNull();
    expect(checkSyntax("const x = <div", "a.tsx")).toMatch(/./);
  });
});
