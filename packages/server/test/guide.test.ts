import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { createGuide } from "../src/code/guide";

it("supplies current project patterns, keeps existing drift and flags only new literal uses", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-guide-")));
  try {
    const before = 'export function Action(){return <button className="rounded-[17px]">private copy</button>}';
    fs.writeFileSync(path.join(root, "Action.tsx"), before);
    fs.writeFileSync(path.join(root, ".env.local"), "POINT_EDIT_API_KEY=example-private-key");
    const theme = path.join(root, "theme.css");
    fs.writeFileSync(theme, "@theme { --radius-card: 17px; }");
    const load = createGuide(root);
    const guide = await load();
    expect(guide.text).toContain("Action.tsx");
    expect(guide.text).toContain("card");
    expect(guide.text).not.toMatch(/private copy|example-private-key/);
    expect(guide.examples.get("button")).toBe("rounded-card");
    expect(guide.normalize("hover:rounded-[17px] p-4")).toBe("hover:rounded-card p-4");
    expect(guide.check("Action.tsx", before.replace("private copy", "after"), before).status).toBe("pass");
    expect(guide.check("New.tsx", before)).toMatchObject({ status: "fail", problems: [expect.stringContaining("card")] });
    fs.writeFileSync(theme, "@theme { --radius-different: 25px; }");
    expect((await load()).check("New.tsx", before).status).toBe("pass");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
