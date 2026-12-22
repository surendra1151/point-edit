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
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^18.3.1", tailwindcss: "^4.0.0" } }));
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

describe("around a component's use", () => {
  const around = (code: string, within?: { line: number; column: number }, nth = 0) => {
    const r = placeJsx(code, "a.tsx", { usage: "Side", nth, within }, "after", "<p />");
    return "code" in r ? r.code : r.error;
  };
  it("goes next to the whole condition, wraps a lone return or a prop, and isn't fooled by memo", () => {
    expect(around("const A = () => <div>{open && <Side />}</div>;")).toMatch(/\{open && <Side \/>\}\n\s*<p \/><\/div>/);
    expect(around("function A() {\n  return <Side />;\n}")).toMatch(/return <>\n\s+<Side \/>\n\s+<p \/>\n\s+<\/>;/);
    expect(around("const A = () => <Card icon={<Side />} />;")).toMatch(/icon=\{<>\n\s*<Side \/>\n\s*<p \/>\n\s*<\/>\}/);
    expect(around("const A = memo(() => <div><Side /></div>);")).toMatch(/<Side \/>\n\s*<p \/>/);
    expect(around("const A = () => <ul>{xs.map((x) => <Side key={x} />)}</ul>;")).toContain("in a list");
  });
  it("picks the use inside the element that holds it on the page", () => {
    const code = 'const A = () => (\n  <div>\n    <Side />\n    <main>\n      <Side id="b" />\n    </main>\n  </div>\n);';
    expect(around(code, { line: 4, column: 5 })).toMatch(/id="b" \/>\n\s+<p \/>/);
  });
});

describe("compose service", () => {
  const draftReply = (name: string, code: string) => reply({ name, summary: `${name} card`, code });

  it("drafts a checked component into a preview file, then places it through a plan that creates the file", async () => {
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
    expect(JSON.parse(fs.readFileSync(path.join(draftDir(root), `${draft.id}.json`), "utf8"))).toMatchObject({
      name: "PricingCard",
      file: "src/components/PricingCard.tsx",
    });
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

  it("places elements and components at a distance from the container's borders", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const compose = service();
    const target = { file: "src/components/Welcome.tsx", line: 3, column: 5, component: "Welcome" };
    const free = { classes: "absolute top-6 right-8", relative: true };
    const plan = await compose.handle({
      action: "element",
      element: { kind: "button", className: "btn mt-4" },
      target,
      position: "inside-end",
      free,
    });
    if (!(plan.ok && plan.action === "plan")) throw new Error(JSON.stringify(plan));
    expect(plan.files[0].diff).toContain('className="btn absolute top-6 right-8">New button</button>');
    expect(plan.files[0].diff).toMatch(/\+.*className="relative/);
    expect(await compose.handle({ action: "place", source: target, target, position: "inside-end", free })).toMatchObject({
      ok: false,
      error: "Welcome can't go inside itself.",
    });

    const made = await compose.handle({ action: "blank", name: "FreeBox" });
    if (!(made.ok && made.action === "blank")) throw new Error("no blank");
    const inner = await compose.handle({ action: "blank", name: "FreeBit" });
    if (!(inner.ok && inner.action === "blank")) throw new Error("no blank");
    const placed = await compose.handle({
      action: "place",
      source: { draftId: inner.draft.id },
      target: { draftId: made.draft.id },
      position: "inside-end",
      free,
    });
    if (!(placed.ok && placed.action === "draft-updated")) throw new Error(JSON.stringify(placed));
    expect(placed.draft.code).toContain('<section className="relative flex');
    expect(placed.draft.code).toContain('<div className="absolute top-6 right-8"><FreeBit /></div>');
  });

  it("before, after or in place of a component's outer element edits the file that uses it", async () => {
    vi.stubGlobal("fetch", vi.fn());
    fs.writeFileSync(
      path.join(root, "src/App.tsx"),
      `import Welcome from "./components/Welcome";\nimport Badge from "./components/Badge";\n\nexport default function App() {\n  return (\n    <main>\n      <Welcome />\n      {[1, 2].map((n) => <Badge key={n} />)}\n    </main>\n  );\n}\n`,
    );
    fs.writeFileSync(path.join(root, "src/components/Badge.tsx"), BADGE);
    const compose = service();
    const welcomeRoot = {
      file: "src/components/Welcome.tsx",
      line: 3,
      column: 5,
      component: "Welcome",
      usage: [{ file: "src/App.tsx", nth: 0 }],
    };
    const after = await compose.handle({ action: "element", element: { kind: "text" }, target: welcomeRoot, position: "after" });
    if (!(after.ok && after.action === "plan")) throw new Error(JSON.stringify(after));
    expect(after.file).toBe("src/App.tsx");
    expect(after.summary).toBe("Add a text right after Welcome (App.tsx:7)");
    expect(after.files[0].diff).toMatch(/ {6}<Welcome \/>\n\+ {6}<p /);

    // Inside still means the component's own file.
    const inside = await compose.handle({
      action: "element",
      element: { kind: "text" },
      target: welcomeRoot,
      position: "inside-end",
    });
    expect(inside).toMatchObject({ ok: true, file: "src/components/Welcome.tsx" });

    // In a list, a sibling would repeat for every item: refused.
    const listed = await compose.handle({
      action: "element",
      element: { kind: "text" },
      target: {
        file: "src/components/Badge.tsx",
        line: 2,
        column: 10,
        component: "Badge",
        usage: [{ file: "src/App.tsx", nth: 0 }],
      },
      position: "before",
    });
    expect(listed).toMatchObject({ ok: false, error: expect.stringContaining("rendered in a list") });

    // Replace Welcome with Badge where App uses it; Welcome's now-unused import goes.
    const swapped = await compose.handle({
      action: "replace",
      source: { file: "src/components/Badge.tsx", line: 2, column: 10, component: "Badge" },
      target: welcomeRoot,
    });
    if (!(swapped.ok && swapped.action === "plan")) throw new Error(JSON.stringify(swapped));
    expect(swapped.summary).toBe("Replace Welcome with Badge (App.tsx:7)");
    expect(swapped.files[0].diff).toContain('-import Welcome from "./components/Welcome";');
    expect(swapped.files[0].diff).toContain("-      <Welcome />\n+      <Badge />");
  });

  it("starts a blank draft, fills it with elements, and refuses a taken name", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const compose = service();
    const made = await compose.handle({ action: "blank", name: "Plans" });
    if (!(made.ok && made.action === "blank")) throw new Error(JSON.stringify(made));
    expect(made.draft).toMatchObject({ name: "Plans", file: "src/components/Plans.tsx", model: "none" });
    expect(made.draft.code).not.toMatch(/<h\d|<p/);

    const added = await compose.handle({
      action: "element",
      element: { kind: "button" },
      target: { draftId: made.draft.id },
      position: "inside-end",
    });
    if (!(added.ok && added.action === "draft-updated")) throw new Error(JSON.stringify(added));
    expect(added.draft.code).toMatch(/border-dashed[^>]*>\n\s+<button type="button"[^>]*>New button<\/button>\n\s+<\/section>/);

    // An element inside the draft, by its line and column (as the preview's data-pe-id gives them).
    const before = await compose.handle({
      action: "element",
      element: { kind: "badge", text: "Beta" },
      target: { draftId: made.draft.id, line: 4, column: 7 },
      position: "before",
    });
    if (!(before.ok && before.action === "draft-updated")) throw new Error(JSON.stringify(before));
    expect(before.draft.code).toMatch(/>Beta<\/span>\n\s+<button/);
    expect(fs.readFileSync(path.join(draftDir(root), `${made.draft.id}.tsx`), "utf8")).toContain(">Beta</span>");

    expect(await compose.handle({ action: "blank", name: "Welcome" })).toMatchObject({ ok: false });
    expect(await compose.handle({ action: "blank", name: "plans" })).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("beside a page component used in a draft", () => {
  it("adds, places and moves in the draft's own code, not its preview file", async () => {
    vi.stubGlobal("fetch", vi.fn());
    fs.writeFileSync(path.join(root, "src/components/Badge.tsx"), BADGE);
    const compose = createComposeService(root, config, createApplyService(root));
    const made = await compose.handle({ action: "blank", name: "Plans" });
    if (!(made.ok && made.action === "blank")) throw new Error(JSON.stringify(made));
    const { id } = made.draft;
    const welcome = { file: "src/components/Welcome.tsx", line: 3, column: 5, component: "Welcome" };
    const change = async (request: Parameters<typeof compose.handle>[0]) => {
      const r = await compose.handle(request);
      if (!(r.ok && r.action === "draft-updated")) throw new Error(JSON.stringify(r));
      return r.draft.code;
    };
    await change({ action: "place", source: welcome, target: { draftId: id }, position: "inside-end" });

    // As the page describes it: Welcome's own element, used in the draft's preview file.
    const usedHere = { ...welcome, usage: [{ file: `.point-edit/drafts/${id}.tsx`, nth: 0 }] };
    expect(
      await change({ action: "element", element: { kind: "button" }, target: usedHere, position: "after" }),
    ).toMatch(/<Welcome \/>\n\s+<button[^>]*>New button<\/button>/);
    const badge = { file: "src/components/Badge.tsx", line: 2, column: 10, component: "Badge" };
    expect(await change({ action: "place", source: badge, target: usedHere, position: "before" })).toMatch(
      /<Badge \/>\n\s+<Welcome \/>/,
    );
    const badgeHere = { ...badge, usage: [{ file: `.point-edit/drafts/${id}.tsx`, nth: 0 }] };
    const moved = await change({ action: "move", source: badgeHere, target: usedHere, position: "after" });
    expect(moved).toMatch(/<Welcome \/>\n\s+<Badge \/>/);
    expect(moved.match(/<Badge \/>/g)).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, "src/components/Welcome.tsx"), "utf8")).toBe(WELCOME);

    // Inside it is still its own file, through a plan.
    expect(
      await compose.handle({ action: "element", element: { kind: "button" }, target: usedHere, position: "inside-end" }),
    ).toMatchObject({ ok: true, action: "plan", file: "src/components/Welcome.tsx" });
  });
});

describe("drafts on disk", () => {
  it("survive a restart with their children, pick up edits made in an editor, and adopt loose files", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const make = () => createComposeService(root, {}, createApplyService(root));
    const first = make();
    const inner = await first.handle({ action: "blank", name: "InnerBit" });
    const outer = await first.handle({ action: "blank", name: "OuterBit" });
    if (!(inner.ok && inner.action === "blank" && outer.ok && outer.action === "blank")) throw new Error("no blank");
    const placed = await first.handle({
      action: "place",
      source: { draftId: inner.draft.id },
      target: { draftId: outer.draft.id },
      position: "inside-end",
    });
    if (!(placed.ok && placed.action === "draft-updated")) throw new Error("not placed");
    expect(placed.draft.code).toContain('from "./InnerBit"');
    const onDisk = path.join(draftDir(root), `${outer.draft.id}.tsx`);
    expect(fs.readFileSync(onDisk, "utf8")).toContain(`from "/.point-edit/drafts/${inner.draft.id}.tsx"`);

    // Edited by hand, plus a component nobody registered, then a new server.
    fs.writeFileSync(onDisk, fs.readFileSync(onDisk, "utf8").replace("gap-4", "gap-8"));
    fs.writeFileSync(path.join(draftDir(root), "imported.tsx"), BADGE);
    const listed = await make().handle({ action: "list" });
    if (!(listed.ok && listed.action === "list")) throw new Error("no list");
    const again = listed.drafts.find((d) => d.name === "OuterBit")!;
    expect(again.code).toBe(placed.draft.code.replace("gap-4", "gap-8"));
    expect(again.children).toEqual([inner.draft.id]);
    expect(again.checks.length).toBeGreaterThan(0);
    expect(listed.drafts.find((d) => d.name === "Badge")).toMatchObject({ id: "imported", file: "src/components/Badge.tsx" });
  });

  it("a list from another tab doesn't drop a draft that's still being made", async () => {
    const compose = createComposeService(root, {}, createApplyService(root));
    let made = false;
    const making = compose.handle({ action: "blank", name: "BusyBit" }).finally(() => (made = true));
    while (!made) {
      await compose.handle({ action: "list" });
      await new Promise((r) => setTimeout(r, 0));
    }
    await making;
    const listed = await compose.handle({ action: "list" });
    expect(listed).toMatchObject({ ok: true, drafts: [{ name: "BusyBit" }] });
  });
});

describe("moving existing elements", () => {
  it("moves one to another component through a plan that changes both files", async () => {
    vi.stubGlobal("fetch", vi.fn());
    fs.writeFileSync(
      path.join(root, "src/components/Pricing.tsx"),
      PRICING.replace("<h3>{plan}</h3>", '<h3>{plan}</h3>\n      <p className="mt-2 text-sm">Cheap</p>'),
    );
    const compose = createComposeService(root, {}, createApplyService(root));
    const source = { file: "src/components/Pricing.tsx", line: 5, column: 7, component: "PricingCard" };
    const target = { file: "src/components/Welcome.tsx", line: 4, column: 7, component: "Welcome" };
    const plan = await compose.handle({ action: "move", source, target, position: "after", spacing: "mt-6", label: "text" });
    if (!(plan.ok && plan.action === "plan")) throw new Error(JSON.stringify(plan));
    expect(plan.summary).toBe("Move the text right after Welcome (Welcome.tsx:4)");
    expect(plan.files.map((f) => f.file).sort()).toEqual(["src/components/Pricing.tsx", "src/components/Welcome.tsx"]);
    expect(plan.files.find((f) => f.file.endsWith("Welcome.tsx"))!.diff).toContain(
      '+      <p className="text-sm mt-6">Cheap</p>',
    );

    const title = { ...source, line: 4 };
    expect(await compose.handle({ action: "move", source: title, target, position: "after", copy: true })).toMatchObject({
      ok: false,
      error: expect.stringContaining("It uses plan, which doesn't exist there. Say how"),
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("classCandidates", () => {
  it("collects class-like words from string literals", () => {
    expect(classCandidates(PRICING)).toEqual(expect.arrayContaining(["rounded-xl", "p-4", "shadow-lg", "Pro"]));
  });
});
