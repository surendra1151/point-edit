import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposeLine, ComposeSpot } from "@point-edit/core";
import { createApplyService, createComposeService, readTurn } from "../src/index";

vi.mock("../src/compose/visual.js", () => ({
  verifyVisual: vi.fn(async () => ({ id: "layout", status: "pass", label: "Chromium", problems: [] })),
}));

const SPOTS: ComposeSpot[] = [
  { label: "App", places: ["inside-start", "inside-end"], file: "src/App.tsx" },
  { label: "Stats", inside: "App", text: "Requests 1.28M", places: ["before", "after"], file: "src/Stats.tsx" },
  { label: "ProjectGrid", inside: "App", places: ["before", "after"], file: "src/ProjectGrid.tsx" },
];
const read = (answer: unknown, hasDraft = false) => readTurn(JSON.stringify(answer), SPOTS, hasDraft);

describe("readTurn", () => {
  it("reads a question with replies to offer", () => {
    expect(read({ say: "Where?", do: "ask", replies: ["After Stats", "After Stats", "", 4, "Keep it as a draft"] })).toEqual({
      say: "Where?",
      replies: ["After Stats", "Keep it as a draft"],
      step: null,
    });
  });

  it("reads what to do, with the place as an index", () => {
    const draft = { say: "On it.", do: "draft", brief: "A team list", name: "TeamList" };
    expect(read({ ...draft, place: { spot: 2, position: "after" } })).toMatchObject({
      step: { do: "draft", brief: "A team list", name: "TeamList", place: { spot: 1, position: "after" } },
    });
    expect(read({ ...draft, name: "team list", place: "pick" })).toMatchObject({ step: { place: "pick" } });
    expect(read({ ...draft, name: "team list", place: "pick" })).not.toHaveProperty("step.name");
    expect(read({ say: "Ok", do: "revise", request: "denser" }, true)).toMatchObject({ step: { do: "revise", request: "denser" } });
    expect(read({ say: "Ok", do: "place", place: "draft" }, true)).toMatchObject({ step: { do: "place", place: "draft" } });
  });

  it("never drafts without a place that's really there, nor touches a draft that isn't", () => {
    const draft = { say: "On it.", do: "draft", brief: "A team list" };
    for (const place of [undefined, null, "none", { spot: 9, position: "after" }, { spot: 1, position: "after" }, "somewhere"])
      expect(read({ ...draft, place })).toHaveProperty("problem");
    expect(read({ say: "Ok", do: "revise", request: "denser" })).toHaveProperty("problem");
    expect(read({ say: "Ok", do: "place", place: "pick" })).toHaveProperty("problem");
    expect(read({ do: "ask" })).toHaveProperty("problem");
    expect(read({ say: "Hm", do: "dance" })).toHaveProperty("problem");
    expect(readTurn("sure!", SPOTS, false)).toHaveProperty("problem");
  });
});

describe("the conversation", () => {
  let root = "";
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-chat-")));
    fs.mkdirSync(path.join(root, ".git"));
    write("package.json", JSON.stringify({ dependencies: { react: "^18.3.1" } }));
    write("AGENTS.md", "Use sentence case.");
    write("src/app.css", "@theme {\n  --color-brand: #0af;\n}\n");
    write("src/Stats.tsx", `export default function Stats() {\n  return <p className="text-sm">Stats code</p>;\n}\n`);
    write("src/ProjectGrid.tsx", `export default function ProjectGrid() {\n  return <p>Grid code</p>;\n}\n`);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const reply = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  const ask = { say: "What should it show?", do: "ask", replies: [] };
  const setUp = (...answers: unknown[]) => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(reply(answers.shift() ?? ask)));
    vi.stubGlobal("fetch", fetchMock);
    const compose = createComposeService(root, { apiKey: "k", model: "m" }, createApplyService(root));
    const sent = (i = -1) =>
      JSON.parse(String((fetchMock.mock.calls.at(i) as [string, RequestInit])[1].body)).messages as { role: string; content: string }[];
    const say = (lines: ComposeLine[], spots = SPOTS, draftId?: string) => compose.handle({ action: "chat", lines, spots, draftId });
    return { compose, sent, say, fetchMock };
  };
  const first: ComposeLine = { role: "user", text: "create a component" };

  it("gives the AI the page and the project, and the code of what's selected or mentioned, once", async () => {
    const { sent, say } = setUp();
    const lines: ComposeLine[] = [
      { ...first, on: "Stats" },
      { role: "assistant", text: "Should it go after ProjectGrid?" },
      { role: "user", text: "yes, below the stats" },
    ];
    expect(await say(lines)).toEqual({ ok: true, action: "chat", say: "What should it show?", replies: [], step: null });
    const [, context, one, two, three] = sent();
    expect(context.content).toContain("Use sentence case.");
    expect(context.content).toContain('2. Stats (in App): shows "Requests 1.28M". Allowed: before, after');
    expect(context.content).toContain("- color: brand");
    expect(one.content).toContain("Stats code");
    expect(one.content).toContain("[They have Stats selected.]");
    expect(two.role).toBe("assistant");
    expect(three.content).toContain("Grid code");
    expect(three.content).not.toContain("Stats code");
    expect(three.content).toContain("[Nothing is drafted yet.]");
  });

  it("keeps the context to the letter until the page or the project changes", async () => {
    const { sent, say } = setUp();
    const context = () => sent()[1].content;
    await say([first]);
    const start = context();
    // Live numbers and another selection: still the same page.
    await say([{ ...first, on: "Stats" }], SPOTS.map((s) => ({ ...s, text: s.text?.replace("1.28M", "1.31M") })));
    expect(context()).toBe(start);
    // Nothing read again either.
    const reads = vi.spyOn(fs, "readFileSync");
    await say([first]);
    expect(reads).not.toHaveBeenCalled();
    reads.mockRestore();

    await say([first], SPOTS.slice(0, 2));
    expect(context()).not.toContain("ProjectGrid (in App)");
    write("src/Badge.tsx", `export function Badge() {\n  return <b className="rounded-full">New</b>;\n}\n`);
    await say([first]);
    expect(context()).toContain("Badge()");
    write("AGENTS.md", "Use Title Case everywhere.");
    await say([first]);
    expect(context()).toContain("Title Case");
  });

  it("only adds to the conversation, so what was sent before starts the next request", async () => {
    const { sent, say } = setUp();
    await say([first]);
    const before = sent();
    await say([first, { role: "assistant", text: "What?" }, { role: "user", text: "a list" }]);
    expect(sent().slice(0, before.length - 1)).toEqual(before.slice(0, -1));
  });

  it("sends back an answer that can't be used, and gives up after three", async () => {
    const { sent, say, fetchMock } = setUp({ say: "Building!", do: "draft", brief: "A list" }, { say: "Where should it go?", do: "ask" });
    expect(await say([first])).toMatchObject({ ok: true, say: "Where should it go?", step: null });
    expect(sent().at(-1)!.content).toContain("If they haven't said where it goes, ask.");
    fetchMock.mockImplementation(() => Promise.resolve(reply({ say: "Building!", do: "draft" })));
    fetchMock.mockClear();
    expect(await say([first])).toMatchObject({ ok: false, error: expect.stringContaining("Try again") });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("uses a name only when they gave it", async () => {
    const draft = { say: "On it.", do: "draft", brief: "A team list", name: "TeamList", place: "draft" };
    const { say } = setUp(draft, draft);
    expect(await say([first])).not.toHaveProperty("step.name");
    expect(await say([{ role: "user", text: "a list of people, call it TeamList" }])).toHaveProperty("step.name", "TeamList");
  });

  it("says when there's nothing to answer, no key, or the draft is gone", async () => {
    const { sent, say } = setUp();
    expect(await say([])).toMatchObject({ ok: false });
    expect(await say([first, { role: "assistant", text: "What?" }])).toMatchObject({ ok: false });
    await say([first], SPOTS, "Gone-1234");
    expect(sent().at(-1)!.content).toContain("The draft is no longer there");
    const keyless = createComposeService(root, {}, createApplyService(root));
    expect(await keyless.handle({ action: "chat", lines: [first], spots: SPOTS })).toMatchObject({
      ok: false,
      error: expect.stringContaining("API key"),
    });
  });

  it("doesn't read files outside the project", async () => {
    const { sent, say } = setUp();
    await say([{ ...first, on: "Stats" }], [{ ...SPOTS[1], file: "../../etc/passwd" }]);
    expect(sent().at(-1)!.content).not.toContain("[The code of");
  });

  it("drafts with what the person said next to the brief", async () => {
    const code = `export default function Plans() {\n  return <p>Plans</p>;\n}\n`;
    const { compose, sent } = setUp({ name: "Plans", summary: "Plans", code }, { verdict: "approve", issues: [] });
    expect(await compose.handle({ action: "draft", description: "Three plans", details: "plans please" })).toMatchObject({
      ok: true,
      draft: { description: "Three plans" },
    });
    expect(sent(0)[1].content).toContain("plans please");
  });
});
