import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classCandidates, createApplyService, createComposeService, draftDir, elementJsx, placeJsx } from "../src/index";

const WELCOME = `export default function Welcome() {
  return (
    <section className="card">
      <h2>Welcome</h2>
      <img src="a.png" alt="" />
    </section>
  );
}
`;
const PRICING = `export default function PricingCard({ plan = "Pro" }: { plan?: string }) {
  return (
    <div className="rounded-xl p-4 shadow-lg">
      <h3>{plan}</h3>
    </div>
  );
}
`;
const BADGE = `export default function Badge() {
  return <span className="text-xs">New</span>;
}
`;

const reply = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
const APPROVE = { verdict: "approve", issues: [] };
const config = { apiKey: "k", model: "m" };

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-compose-")));
  fs.mkdirSync(path.join(root, "src/components"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/components/Welcome.tsx"), WELCOME);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^18.3.1" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

const placeIn = (position: Parameters<typeof placeJsx>[3], line = 4, column = 7) =>
  placeJsx(
    WELCOME,
    "a.tsx",
    { line, column },
    position,
    "<PricingCard />",
    "PricingCard",
    'import PricingCard from "./PricingCard";',
  );

describe("placeJsx", () => {
  it("puts the component before, after or inside an element and adds the import once", () => {
    const before = placeIn("before");
    expect("code" in before && before.code).toContain("<PricingCard />\n      <h2>Welcome</h2>");
    const after = placeIn("after");
    expect("code" in after && after.code).toContain("<h2>Welcome</h2>\n      <PricingCard />");
    const inside = placeIn("inside-end", 3, 5);
    expect("code" in inside && inside.code).toContain('<img src="a.png" alt="" />\n      <PricingCard />\n    </section>');
    if ("code" in inside) {
      expect(inside.code.startsWith("export default function Welcome() {") ? false : inside.code.split("\n")[0]).toBe(
        'import PricingCard from "./PricingCard";',
      );
      const again = placeJsx(
        inside.code,
        "a.tsx",
        { line: 4, column: 5 },
        "inside-start",
        "<PricingCard />",
        "PricingCard",
        'import PricingCard from "./PricingCard";',
      );
      expect("code" in again && again.code.match(/import PricingCard/g)).toHaveLength(1);
    }
  });

  it("wraps a component's root in a fragment to add a sibling, and refuses children in a void element", () => {
    const root = placeIn("after", 3, 5);
    expect("code" in root && root.code).toMatch(
      /return \(\n    <>\n    <section[\s\S]*<\/section>\n    <PricingCard \/>\n    <\/>/,
    );
    expect(placeIn("inside-end", 5, 7)).toMatchObject({ error: expect.stringContaining("can't hold") });
    expect(placeIn("before", 40, 1)).toMatchObject({ error: expect.stringContaining("Couldn't find") });
  });
});

describe("compose service", () => {
  const draftReply = (name: string, code: string) => reply({ name, summary: `${name} card`, code });

  it("drafts a checked component into a git-ignored preview, then places it through a plan that creates the file", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(draftReply("PricingCard", PRICING))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const apply = createApplyService(root);
    const compose = createComposeService(root, config, apply);

    const drafted = await compose.handle({ action: "draft", description: "a pricing card", near: "src/components/Welcome.tsx" });
    expect(drafted).toMatchObject({
      ok: true,
      action: "draft",
      draft: { name: "PricingCard", file: "src/components/PricingCard.tsx" },
    });
    if (!drafted.ok || drafted.action !== "draft") return;
    const { draft } = drafted;
    expect(draft.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(fs.readFileSync(path.join(root, draft.previewUrl), "utf8")).toBe(PRICING);
    expect(fs.readFileSync(path.join(draftDir(root), ".gitignore"), "utf8")).toBe("*\n");
    expect(fs.existsSync(path.join(root, draft.file))).toBe(false);
    const prompt = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body)).messages[1].content as string;
    expect(prompt).toContain('Welcome() — import Welcome from "./Welcome";');
    expect(prompt).toContain("Match the style of src/components/Welcome.tsx");

    const planned = await compose.handle({
      action: "place",
      source: { draftId: draft.id },
      target: { file: "src/components/Welcome.tsx", line: 4, column: 7, component: "Welcome" },
      position: "after",
    });
    expect(planned).toMatchObject({ ok: true, action: "plan", drafts: [draft.id], file: "src/components/Welcome.tsx" });
    if (!planned.ok || planned.action !== "plan") return;
    expect(planned.files.map((f) => f.file)).toEqual(["src/components/PricingCard.tsx", "src/components/Welcome.tsx"]);
    expect(planned.files[1].diff).toContain('+import PricingCard from "./PricingCard";');

    const written = apply.write(planned.planId);
    expect(fs.readFileSync(path.join(root, "src/components/PricingCard.tsx"), "utf8")).toBe(PRICING);
    expect(fs.readFileSync(path.join(root, "src/components/Welcome.tsx"), "utf8")).toContain("<PricingCard />");
    if ("applyId" in written) apply.undo(written.applyId);
    expect(fs.existsSync(path.join(root, "src/components/PricingCard.tsx"))).toBe(false);
    expect(fs.readFileSync(path.join(root, "src/components/Welcome.tsx"), "utf8")).toBe(WELCOME);
  });

  it("asks for another name when the component exists, and repairs failed checks", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(draftReply("Welcome", PRICING.replace(/PricingCard/g, "Welcome")))
      .mockResolvedValueOnce(draftReply("PricingCard", PRICING.replace("<h3>", '<h3 dangerouslySetInnerHTML={{ __html: "" }}>')))
      .mockResolvedValueOnce(draftReply("PricingCard", PRICING))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const compose = createComposeService(root, config, createApplyService(root));
    const drafted = await compose.handle({ action: "draft", description: "a pricing card" });
    expect(drafted).toMatchObject({ ok: true, draft: { name: "PricingCard", attempts: 3 } });
    const second = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body)).messages.at(-1).content;
    expect(second).toContain("Welcome already exists");
  });

  it("places a draft inside another draft, previews it, and creates both files together", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(draftReply("PricingCard", PRICING))
      .mockResolvedValueOnce(reply(APPROVE))
      .mockResolvedValueOnce(draftReply("Badge", BADGE))
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const apply = createApplyService(root);
    const compose = createComposeService(root, config, apply);
    const a = await compose.handle({ action: "draft", description: "pricing" });
    const b = await compose.handle({ action: "draft", description: "badge" });
    if (!a.ok || a.action !== "draft" || !b.ok || b.action !== "draft") throw new Error("drafts failed");

    const updated = await compose.handle({
      action: "place",
      source: { draftId: b.draft.id },
      target: { draftId: a.draft.id },
      position: "inside-end",
    });
    expect(updated).toMatchObject({ ok: true, action: "draft-updated", draft: { children: [b.draft.id] } });
    const preview = fs.readFileSync(path.join(root, a.draft.previewUrl), "utf8");
    expect(preview).toContain(`import Badge from "/.point-edit/drafts/${b.draft.id}.tsx";`);
    expect(preview).toContain("<Badge />");

    const created = await compose.handle({ action: "create", draftId: a.draft.id });
    expect(created).toMatchObject({ ok: true, action: "plan", drafts: [a.draft.id, b.draft.id] });
    if (created.ok && created.action === "plan") {
      expect(created.files.map((f) => f.file).sort()).toEqual(["src/components/Badge.tsx", "src/components/PricingCard.tsx"]);
    }
    expect(
      await compose.handle({
        action: "place",
        source: { draftId: a.draft.id },
        target: { draftId: b.draft.id },
        position: "inside-end",
      }),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("inside itself"),
    });
  });

  it("wires a draft to an element with a guarded AI change that also creates the draft's file", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(draftReply("PricingCard", PRICING))
      .mockResolvedValueOnce(reply(APPROVE))
      .mockResolvedValueOnce(
        reply({
          summary: "Heading toggles the pricing card",
          edits: [
            {
              search: "export default function Welcome() {",
              replace:
                'import { useState } from "react";\nimport PricingCard from "./PricingCard";\n\nexport default function Welcome() {\n  const [open, setOpen] = useState(false);',
            },
            {
              search: "<h2>Welcome</h2>",
              replace:
                '<button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Welcome</button>\n      {open && <PricingCard />}',
            },
          ],
        }),
      )
      .mockResolvedValueOnce(reply(APPROVE));
    vi.stubGlobal("fetch", fetchMock);
    const compose = createComposeService(root, config, createApplyService(root));
    const a = await compose.handle({ action: "draft", description: "pricing" });
    if (!a.ok || a.action !== "draft") throw new Error("draft failed");
    const wired = await compose.handle({
      action: "wire",
      source: { draftId: a.draft.id },
      target: { file: "src/components/Welcome.tsx", line: 4, column: 7, component: "Welcome" },
      behaviour: "toggle",
    });
    expect(wired).toMatchObject({ ok: true, action: "plan", drafts: [a.draft.id] });
    if (wired.ok && wired.action === "plan")
      expect(wired.files.map((f) => f.file)).toEqual(["src/components/PricingCard.tsx", "src/components/Welcome.tsx"]);
    const ask = JSON.parse(String((fetchMock.mock.calls[2] as [string, RequestInit])[1].body)).messages[1].content as string;
    expect(ask).toContain('Import it with exactly: import PricingCard from "./PricingCard";');
    expect(ask).toContain("New file src/components/PricingCard.tsx");
  });

  it("links existing components only when they're exported, and discards drafts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValueOnce(draftReply("Badge", BADGE)).mockResolvedValueOnce(reply(APPROVE)),
    );
    fs.writeFileSync(path.join(root, "src/components/Inner.tsx"), "function Inner() { return <i />; }\n");
    const compose = createComposeService(root, config, createApplyService(root));
    expect(
      await compose.handle({
        action: "place",
        source: { file: "src/components/Inner.tsx", line: 1, column: 29, component: "Inner" },
        target: { file: "src/components/Welcome.tsx", line: 4, column: 7 },
        position: "after",
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("isn't exported") });
    const b = await compose.handle({ action: "draft", description: "badge" });
    if (!b.ok || b.action !== "draft") throw new Error("draft failed");
    await compose.handle({ action: "discard", draftId: b.draft.id });
    expect(fs.existsSync(path.join(root, b.draft.previewUrl))).toBe(false);
    expect(await compose.handle({ action: "list" })).toMatchObject({ ok: true, drafts: [] });
  });
});

describe("elements", () => {
  const service = () => createComposeService(root, config, createApplyService(root));

  it("writes a new element from the palette with no AI: matched classes, cleaned text, the right tag", () => {
    expect(elementJsx({ kind: "button" })).toBe(
      '<button type="button" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">New button</button>',
    );
    expect(elementJsx({ kind: "heading", tag: "h3", className: 'text-2xl" onClick={x}', text: "Hi {there} <b>" })).toBe(
      '<h3 className="text-2xl onClick=x">Hi there b</h3>',
    );
    expect(elementJsx({ kind: "heading", tag: "script" })).toMatch(/^<h2 /);
    expect(elementJsx({ kind: "input", className: "w-[calc(100%-2rem)]" })).toBe(
      '<input type="text" aria-label="New field" placeholder="Type here" className="w-[calc(100%-2rem)]" />',
    );
    expect(elementJsx({ kind: "list" })).toContain("<li>First item</li>");
  });

  it("places an element in a project file through a checked plan, and refuses children in a void element", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const compose = service();
    const plan = await compose.handle({
      action: "element",
      element: { kind: "button", className: "btn" },
      target: { file: "src/components/Welcome.tsx", line: 4, column: 7, component: "Welcome" },
      position: "after",
    });
    expect(plan).toMatchObject({ ok: true, action: "plan", model: "none", file: "src/components/Welcome.tsx" });
    if (!(plan.ok && plan.action === "plan")) throw new Error("no plan");
    expect(plan.summary).toBe("Add a button right after Welcome (Welcome.tsx:4)");
    expect(plan.files[0].diff).toContain('+      <button type="button" className="btn">New button</button>');
    expect(plan.checks.find((c) => c.id === "a11y")?.status).toBe("pass");
    expect(fetch).not.toHaveBeenCalled();

    const intoImage = await compose.handle({
      action: "element",
      element: { kind: "text" },
      target: { file: "src/components/Welcome.tsx", line: 5, column: 7 },
      position: "inside-end",
    });
    expect(intoImage).toMatchObject({ ok: false, error: expect.stringContaining("<img> can't hold anything") });
  });

  it("starts a blank draft, fills it with elements, and refuses a taken name", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const compose = service();
    const made = await compose.handle({ action: "blank", name: "Plans" });
    if (!(made.ok && made.action === "blank")) throw new Error(JSON.stringify(made));
    expect(made.draft).toMatchObject({ name: "Plans", file: "src/components/Plans.tsx", model: "none" });
    expect(fs.readFileSync(path.join(draftDir(root), `${made.draft.id}.tsx`), "utf8")).toContain("<h2");

    const added = await compose.handle({
      action: "element",
      element: { kind: "button" },
      target: { draftId: made.draft.id },
      position: "inside-end",
    });
    if (!(added.ok && added.action === "draft-updated")) throw new Error(JSON.stringify(added));
    expect(added.draft.code).toMatch(/<\/h2>\n\s+<button type="button"[^>]*>New button<\/button>\n\s+<\/section>/);

    // An element inside the draft, by its line and column (as the preview's data-pe-id gives them).
    const before = await compose.handle({
      action: "element",
      element: { kind: "badge", text: "Beta" },
      target: { draftId: made.draft.id, line: 4, column: 7 },
      position: "before",
    });
    if (!(before.ok && before.action === "draft-updated")) throw new Error(JSON.stringify(before));
    expect(before.draft.code).toMatch(/>Beta<\/span>\n\s+<h2/);
    expect(fs.readFileSync(path.join(draftDir(root), `${made.draft.id}.tsx`), "utf8")).toContain(">Beta</span>");

    expect(await compose.handle({ action: "blank", name: "Welcome" })).toMatchObject({ ok: false });
    expect(await compose.handle({ action: "blank", name: "plans" })).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("classCandidates", () => {
  it("collects class-like words from string literals", () => {
    expect(classCandidates(PRICING)).toEqual(expect.arrayContaining(["rounded-xl", "p-4", "shadow-lg", "Pro"]));
  });
});
