import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComposeSpot } from "@point-edit/core";
import { createApplyService, createComposeService, readQuestions } from "../src/index";

const SPOTS: ComposeSpot[] = [
  { label: "App", places: ["inside-start", "inside-end"] },
  { label: "Stats", inside: "App", text: "Requests 1.28M", places: ["before", "after", "inside-start", "inside-end"] },
  { label: "Deploys", inside: "App", places: ["before", "after", "inside-start", "inside-end"] },
];
const read = (answer: unknown, spots = SPOTS) => readQuestions(JSON.stringify(answer), spots);
const last = (r: ReturnType<typeof read>) => r.questions.at(-1)!;

describe("readQuestions", () => {
  it("asks nothing when the description settles everything", () => {
    expect(read({ place: { spot: 2, position: "after" }, questions: [] })).toEqual({
      place: { spot: 1, position: "after" },
      questions: [],
    });
    expect(read({ place: "draft", questions: [] })).toEqual({ place: "draft", questions: [] });
  });

  it("asks where it goes, with the suggested places and staying a draft", () => {
    const r = read({
      place: null,
      placeQuestion: "Where should the pricing card go?",
      suggestions: [
        { spot: 2, position: "after" },
        { spot: 1, position: "inside-end" },
      ],
      questions: [{ question: "What should it show?", options: ["One plan", "Three plans"] }],
    });
    expect(r.place).toBeNull();
    expect(r.questions[0]).toEqual({ question: "What should it show?", options: [{ label: "One plan" }, { label: "Three plans" }] });
    expect(last(r)).toEqual({
      question: "Where should the pricing card go?",
      about: "place",
      options: [
        { label: "After Stats", place: { spot: 1, position: "after" } },
        { label: "Inside App, at the end", place: { spot: 0, position: "inside-end" } },
        { label: "Pick the place on the canvas", place: "pick" },
        { label: "Keep it as a draft for now", place: "draft" },
      ],
    });
  });

  it("drops places that don't exist or aren't allowed, and questions that can't be answered", () => {
    const r = read({
      place: { spot: 1, position: "after" }, // nothing can sit beside the app's root
      suggestions: [{ spot: 9, position: "after" }, { spot: 0, position: "after" }, { spot: 3, position: "sideways" }, null],
      questions: [{ question: "Which?", options: ["Only one"] }, { options: ["a", "b"] }, "no", null],
    });
    expect(r.place).toBeNull();
    expect(r.questions).toHaveLength(1);
    expect(last(r).options.map((o) => o.place)).toEqual(["pick", "draft"]);
  });

  it("suggests what is selected first, and still asks where when the answer is unusable", () => {
    const r = readQuestions("not json", [SPOTS[0], SPOTS[1], { ...SPOTS[2], selected: true }]);
    expect(last(r).options[0]).toEqual({ label: "After Deploys", place: { spot: 2, position: "after" } });
    expect(last(r).question).toContain("stay a draft");
  });

  it("keeps it a draft when the page has nowhere to put it", () => {
    expect(read({ place: null, questions: [] }, [])).toEqual({ place: "draft", questions: [] });
  });
});

describe("asking before drafting", () => {
  let root = "";
  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("tells the AI about the page, and gives the answers to the draft", async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-ask-")));
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^18.3.1" } }));
    const reply = (content: unknown) =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
    const code = `export default function Plans() {\n  return <p>Plans</p>;\n}\n`;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ place: { spot: 2, position: "after" }, questions: [] }))
      .mockResolvedValueOnce(reply({ name: "Plans", summary: "Plans", code }))
      .mockResolvedValueOnce(reply({ verdict: "approve", issues: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const compose = createComposeService(root, { apiKey: "k", model: "m" }, createApplyService(root));
    const sent = (i: number) =>
      JSON.parse(String((fetchMock.mock.calls[i] as [string, RequestInit])[1].body)).messages[1].content as string;

    expect(await compose.handle({ action: "ask", description: " ", spots: SPOTS })).toMatchObject({ ok: false });
    expect(await compose.handle({ action: "ask", description: "plans below the stats", spots: SPOTS })).toEqual({
      ok: true,
      action: "ask",
      place: { spot: 1, position: "after" },
      questions: [],
    });
    expect(sent(0)).toContain('2. Stats (in App): shows "Requests 1.28M". Allowed: before, after, inside-start, inside-end');

    const drafted = await compose.handle({ action: "draft", description: "plans", details: "How many plans? Three" });
    expect(drafted).toMatchObject({ ok: true, draft: { description: "plans" } });
    expect(sent(1)).toContain("How many plans? Three");
  });
});
