import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGuide } from "../src/code/guide";
import { compilerSettles, conditionsAt, locateQuote, reviewChange } from "../src/code/review";
import { correctDraft } from "../src/compose/correct";
import { createMemory, failingLines } from "../src/compose/feedback";
import { draftGuidance } from "../src/compose/guidance";
import { promisesConfirmation, promisesTotal } from "../src/compose/behavior";
import { renderSetsState, runtimeProblem } from "../src/compose/runtime";
import { audit, type Trace } from "../src/compose/observer";
import { changes, isChange } from "../src/compose/screen";
import { correctOutline, inPlainWords, makeOutline, readOutline } from "../src/compose/author";
import { calculate, makePlan, needsPlan, planAdvice, planBrief, planProblem, readPlan, type PlanCheck } from "../src/compose/plan";
import { chat, resolveProvider, resolveReviewer } from "../src/handler";

afterEach(() => vi.unstubAllGlobals());

const answer = (content: unknown, finish = "stop") =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: finish }] }));
const refuse = (message: string) => new Response(JSON.stringify({ error: { message } }), { status: 400 });
const stub = (...replies: Response[]) => {
  const mock = vi.fn<typeof fetch>();
  for (const r of replies) mock.mockResolvedValueOnce(r);
  vi.stubGlobal("fetch", mock);
  return { mock, body: (i: number) => JSON.parse(String(mock.mock.calls[i][1]?.body)) };
};

describe("repair feedback", () => {
  it("shows the code at each location and ignores ones outside the file", () => {
    const code = "one\n  two)\nthree";
    expect(failingLines("Syntax error: Unexpected token (2:5).", code)).toBe("The code there:\n2: two)");
    expect(failingLines("- a (line 1)\n- b (line 3)", code)).toContain("1: one\n3: three");
    expect(failingLines("- a (line 90)", code)).toBe("");
    expect(failingLines("Layout", code)).toBe("");
  });
  it("tells a problem that came back from a new one, and keeps what was found earlier", () => {
    const memory = createMemory();
    expect(memory.add("A reviewer found:\n- (line 3) No upper limit")).toEqual({ repeated: false, earlier: [] });
    expect(memory.add("A reviewer found:\n- (line 9) Total never changes")).toEqual({ repeated: false, earlier: ["No upper limit"] });
    expect(memory.add("A reviewer found:\n- (line 12) Total never changes")).toMatchObject({ repeated: true, earlier: ["No upper limit"] });
  });
  it("only talks about undo when it was asked for", () => {
    expect(draftGuidance("cart with quantities", "Cart.tsx")).not.toMatch(/undo/i);
    expect(draftGuidance("cart with undo", "Cart.tsx")).toContain("Undo puts back");
  });
});

describe("crash explanations", () => {
  const error = (name: string, message: string) => Object.assign(new Error(message), { name, stack: "" });
  const say = (e: Error, code = "") => runtimeProblem(e, undefined, code, "src/Cart.tsx");
  it("names the cause without repeating text from the page", () => {
    expect(say(error("ReferenceError", "Cannot access 'price' before initialization"))).toContain("price is used before it is declared");
    expect(say(error("TypeError", "Cannot read properties of undefined (reading 'name')"))).toContain('Reads "name" of undefined');
    expect(say(error("Error", "private customer note"))).toBe("React runtime error. Check default props and dependencies.");
    expect(say(error("TypeError", "private customer note"))).not.toContain("private");
  });
  it("finds the call that sets state while rendering, not the ones in handlers", () => {
    const code = `import { useState } from "react";
export default function Form() {
  const [errors, setErrors] = useState({});
  const validate = () => { setErrors({}); return true; };
  const submit = () => validate();
  return <form onSubmit={submit}><button disabled={!validate()} type="submit">Go</button></form>;
}`;
    expect(renderSetsState(code, "Form.tsx")).toBe(6);
    expect(renderSetsState(code.replace("!validate()", "false"), "Form.tsx")).toBeUndefined();
    expect(say(error("Error", "Minified React error #301; visit https://react.dev"), code)).toMatch(/Too many re-renders.*\(line 6\)/);
  });
});

it("explains a crash caused by a prop without a default", () => {
  const error = Object.assign(new Error("Cannot read properties of undefined (reading 'find')"), { name: "TypeError", stack: "" });
  const code = "export default function Picker({ variants, onAdd, size = 1 }) { return variants.find(Boolean) }";
  expect(runtimeProblem(error, undefined, code, "Picker.tsx")).toContain("variants has no default");
});

describe("missing imports", () => {
  const known = new Map([["StatusBadge", 'import StatusBadge from "./StatusBadge";']]);
  const correct = (code: string) => correctDraft(code, "Card.tsx", "Card", known);
  it("adds React, hooks and project components that are used but not imported", () => {
    const { code, fixes } = correct('export default function Card() { const [n] = useState(0); const s: React.CSSProperties = {}; return <StatusBadge>{n}</StatusBadge> }');
    expect(code).toContain('import * as React from "react";');
    expect(code).toContain('import { useState } from "react";');
    expect(code).toContain('import StatusBadge from "./StatusBadge";');
    expect(fixes).toContain("missing imports");
    expect(correct(code)).toEqual({ code, fixes: [] });
  });
  it("leaves names the file has itself, and names nobody knows", () => {
    for (const code of [
      'function StatusBadge() { return <i /> }\nexport default function Card() { return <StatusBadge /> }',
      'export default function Card({ StatusBadge }) { return <StatusBadge /> }',
      'export default function Card() { return <Mystery /> }',
    ]) expect(correct(code)).toEqual({ code, fixes: [] });
  });
});

it("marks a click boundary, and leaves real click handlers for the model", () => {
  const card = (on: string) => `export default function Card() { return <div onClick={${on}}>x</div> }`;
  expect(correctDraft(card("e => e.stopPropagation()"), "Card.tsx", "Card").code).toContain('<div role="presentation" onClick');
  expect(correctDraft(card("e => { e.stopPropagation(); close(); }"), "Card.tsx", "Card").fixes).toEqual([]);
});

describe("reasoning off", () => {
  const send = (owner: Parameters<typeof resolveProvider>[0]) => chat(resolveProvider(owner)!, [], false);
  it("is sent to local models and when asked for, and stays out otherwise", async () => {
    const { body } = stub(answer("{}"), answer("{}"), answer("{}"));
    await send({ apiKey: "k", model: "m", baseUrl: "http://localhost:11434/v1" });
    await send({ apiKey: "k", model: "m", reasoning: "off" });
    await send({ apiKey: "k", model: "m" });
    expect([0, 1, 2].map((i) => body(i).reasoning_effort)).toEqual(["none", "none", undefined]);
  });
  it("is left out from then on for a model that refuses it", async () => {
    const { mock, body } = stub(refuse("reasoning_effort is not supported with this model"), answer("{}"), answer("{}"));
    const owner = { apiKey: "k", model: "m", reasoning: "off" as const };
    expect((await send(owner)).ok).toBe(true);
    await send(owner);
    expect(mock).toHaveBeenCalledTimes(3);
    expect([1, 2].map((i) => body(i).reasoning_effort)).toEqual([undefined, undefined]);
  });
});

describe("component review", () => {
  const source = 'export default function Card() {\n  return (\n    <p>\n      Total $20\n    </p>\n  );\n}\n';
  const review = (previous?: string[]) => reviewChange(resolveProvider({ apiKey: "k", model: "m" })!,
    { request: "a total", file: "Card.tsx", diff: source, rules: "", componentSource: source, previous });
  const finding = { severity: "error", message: "Total is fixed", evidence: "<p>\n  Total $20\n</p>", impact: "Never changes" };
  it("finds a quote over several lines however it was indented", () => {
    expect(locateQuote(source, finding.evidence)).toBe(source.indexOf("<p>"));
    expect(locateQuote(source, "Total $21")).toBe(-1);
    expect(locateQuote("useEffect(() => {\n  // Saves it\n  save();\n})", "useEffect(() => { save(); })")).toBe(0);
    expect(locateQuote(source, "<p>")).toBe(-1);
  });
  it("keeps such a finding, uses a schema and passes on what was found before", async () => {
    const { body } = stub(answer({ verdict: "revise", issues: [finding, finding] }));
    const result = await review(["No undo"]);
    expect(result).toMatchObject({ verdict: "revise", issues: [{ severity: "error", message: expect.stringContaining("(line 3) Total is fixed") }] });
    expect(result.issues).toHaveLength(1);
    expect(body(0).response_format.json_schema.name).toBe("review");
    expect(body(0).messages[1].content).toContain("- No undo");
  });
  it("checks a finding it can't quote instead of dropping the draft", async () => {
    const vague = { verdict: "revise", issues: [{ ...finding, evidence: "somewhere else" }] };
    const claim = (verdict: string) => answer({ code: "Total $20", reasoning: "", verdict });
    stub(answer(vague), answer(vague), claim("real"));
    expect(await review()).toMatchObject({ verdict: "revise", issues: [{ severity: "error", message: "Total is fixed — Never changes" }] });
    stub(answer(vague), answer(vague), claim("wrong"));
    expect(await review()).toMatchObject({ verdict: "approve", issues: [{ severity: "warning" }] });
    stub(answer(vague), answer(vague), answer("?"));
    expect((await review()).verdict).toBe("unavailable");
  });
  it("sends a confirmed warning on when changes are asked for twice without an error", async () => {
    const warning = { ...finding, severity: "warning", evidence: '"Total $20" and the handlers that never change it' };
    const only = { verdict: "revise", issues: [warning] };
    const claim = (verdict: string) => answer({ code: "Total $20", reasoning: "", verdict });
    const { body, mock } = stub(answer(only), answer(only), claim("real"));
    expect(await review()).toEqual({ verdict: "revise", issues: [{ severity: "error", message: "(line 4) Total is fixed — Never changes" }] });
    expect(body(1).messages[0].content).toContain("an error, not a warning");
    expect(mock).toHaveBeenCalledTimes(3);
    // Not confirmed: neither a rewrite nor a pass.
    for (const second of [claim("unclear"), claim("wrong"), answer("?")]) {
      stub(answer(only), answer(only), second);
      expect((await review()).verdict).toBe("unavailable");
    }
    // Nothing to check it against.
    const bare = { verdict: "revise", issues: [{ ...warning, evidence: "somewhere else" }] };
    expect(stub(answer(bare), answer(bare)).mock).toBeDefined();
    expect((await review()).verdict).toBe("unavailable");
    // An approval with warnings stays one.
    stub(answer({ ...only, verdict: "approve" }));
    expect((await review()).verdict).toBe("approve");
  });
  it("asks again once after a cut-off review, and never approves without an answer", async () => {
    const { mock, body } = stub(answer('{"verdict":"rev', "length"), answer({ verdict: "approve", issues: [] }));
    expect((await review()).verdict).toBe("approve");
    expect(body(1).messages[0].content).toContain("cut off");
    expect(mock).toHaveBeenCalledTimes(2);
    stub(answer("{"), answer("{"));
    expect((await review()).verdict).toBe("unavailable");
  });
});

it("takes a second look at each finding, and only proof dismisses it", async () => {
  const source = 'export default function Cart() { return <>{past.length > 0 && <button type="button">Undo</button>}</> }';
  const issue = { severity: "error", message: "Undo is not disabled without history", evidence: '>Undo</button>', impact: "Does nothing" };
  const run = async (...second: Response[]) => {
    const { body } = stub(answer({ verdict: "revise", issues: [issue] }), ...second);
    const result = await reviewChange(resolveProvider({ apiKey: "k", model: "m" })!, { request: "undo", file: "Cart.tsx", diff: source, rules: "", componentSource: source });
    return { result, body };
  };
  const { result, body } = await run(answer({ code: "past.length > 0 &&", reasoning: "", verdict: "wrong" }));
  expect(result).toMatchObject({ verdict: "approve", issues: [{ severity: "warning" }] });
  expect(body(1).messages[1].content).toContain("only on screen while: past.length > 0");
  expect((await run(answer({ code: "", reasoning: "", verdict: "real" }))).result.verdict).toBe("revise");
  expect((await run(answer({ code: "", reasoning: "", verdict: "unclear" }))).result.verdict).toBe("revise");
  // "Wrong" without a line from the component that shows it.
  expect((await run(answer({ code: "reset() clears it", reasoning: "", verdict: "wrong" }))).result.verdict).toBe("revise");
  expect((await run(answer("not JSON"))).result.verdict).toBe("revise");
  expect((await run(refuse("bad request"))).result.verdict).toBe("revise");
  expect(conditionsAt("const a = b ? <i>one</i> : <i>two</i>", "a.tsx", 30)).toEqual(["not (b)"]);
});

it("doesn't let the reviewer overrule what was tested", async () => {
  const source = 'export default function Card() { return <p className="badge">Total $20</p> }';
  const issue = (message: string) => ({ severity: "error", message, evidence: "Total $20", impact: "Broken" });
  const run = (...messages: string[]) => {
    stub(answer({ verdict: "revise", issues: messages.map(issue) }));
    return reviewChange(resolveProvider({ apiKey: "k", model: "m" })!, { request: "a total", file: "Card.tsx", diff: source, rules: "", componentSource: source });
  };
  expect(await run("The class 'badge' is not defined in the project")).toMatchObject({ verdict: "approve", issues: [{ severity: "warning" }] });
  expect(await run("The class 'badge' is not defined in the project", "Total never changes")).toMatchObject({ verdict: "revise", issues: [{ message: expect.stringContaining("never changes") }, { severity: "warning" }] });
});

describe("plain CSS projects", () => {
  it("refuses classes nothing defines, unless the project's classes can come from elsewhere", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-class-")));
    try {
      fs.writeFileSync(path.join(root, "app.css"), ".badge { color: red }");
      fs.writeFileSync(path.join(root, "Badge.tsx"), "export default function Badge() { return <span className=\"badge\">x</span> }");
      const status = async (cls: string) => (await createGuide(root)()).check("Card.tsx", `export default function Card({ on = true }) { return <p className=${cls}>x</p> }`);
      expect(await status('"metric-card badge"')).toMatchObject({ status: "fail", problems: [expect.stringMatching(/"metric-card".*\(line 1\)/)] });
      expect((await status('"badge"')).status).toBe("pass");
      const { fix } = await createGuide(root)();
      const styled = 'export default function Card() { return <p className="gone badge" style={{ margin: 0 }}><i className="gone">x</i></p> }';
      expect(fix("Card.tsx", styled).code).toBe('export default function Card() { return <p className="badge" style={{ margin: 0 }}><i >x</i></p> }');
      expect(fix("Card.tsx", styled.replace("style={{ margin: 0 }}", "")).fixes).toEqual([]);
      expect((await status('{`badge size-${on}`}')).status).toBe("pass");
      expect((await status('{on ? "badge" : "gone"}')).problems).toHaveLength(1);
      fs.writeFileSync(path.join(root, "Old.tsx"), "export default function Old() { return <i className=\"btn\" /> }");
      expect((await status('"metric-card"')).status).toBe("pass");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("offers variables and classes, asks for the variable, and reports colors of its own", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-plain-")));
    try {
      fs.writeFileSync(path.join(root, "app.css"), ":root { --accent: #156144; --link: var(--accent) }\n@media (prefers-color-scheme: dark) { :root { --accent: #fff } }\n.badge { color: var(--accent) }");
      fs.writeFileSync(path.join(root, "Badge.tsx"), "export default function Badge() { return <span className=\"badge\">x</span> }");
      const guide = await createGuide(root)();
      expect(guide.text).toContain('["var(--accent)","#156144"]');
      expect(guide.text).toContain('"badge"');
      expect(guide.text).not.toContain("approved");
      const card = (color: string) => `export default function Card() { return <p style={{ color: "${color}" }}>x</p> }`;
      expect(guide.check("Card.tsx", card("#156144"))).toMatchObject({ status: "fail", problems: [expect.stringContaining("var(--accent)")] });
      expect(guide.fix("Card.tsx", card("#156144"))).toEqual({ code: card("var(--accent)"), fixes: ["color variables"] });
      expect(guide.check("Card.tsx", card("#ff0000"))).toMatchObject({ status: "pass", note: expect.stringContaining("#ff0000") });
      expect(guide.check("Card.tsx", card("var(--accent)")).note).toBeUndefined();
      expect(guide.check("Card.tsx", card("#ff0000"), card("#ff0000")).note).toBeUndefined();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

it("tests behavior only where the request promises it", () => {
  expect(promisesTotal("shopping bag with quantity limits, removal, undo, subtotal")).toBe(true);
  expect(promisesTotal("Show an order with its quantity and total")).toBe(false);
  expect(promisesTotal("checkout wizard with quantity limits and total")).toBe(false);
  expect(promisesConfirmation("Show inline confirmation on valid submission")).toBe(true);
  expect(promisesConfirmation("three-step wizard and final confirmation")).toBe(false);
});

describe("planner", () => {
  const step = (to: string, target = "", value = "") => ({ do: to, target, value });
  const plan = (...checks: unknown[]) => readPlan(JSON.stringify({ samples: "Two mugs.", checks }), "shopping bag with removal and undo");
  const undo = { requirement: "removal and undo", steps: [step("remember"), step("press", "Remove Mug"), step("press", "Undo"), step("expect_same_as_remembered")] };
  it("keeps checks that trace back to the request and end by looking", () => {
    const kept = plan(undo,
      { requirement: "dark mode switch", steps: [step("press", "Dark"), step("expect_text", "Dark")] },
      { requirement: "removal", steps: [step("press", "Remove Mug")] },
      { requirement: "undo", steps: [step("press", "Undo"), step("expect_same_as_remembered")] },
      { requirement: "undo", steps: [step("expect_amount_change")] },
      { requirement: "undo", steps: [step("run_script", "alert(1)"), step("expect_text", "x")] })!;
    expect(kept.checks).toEqual([undo]);
    expect(planBrief(kept)).toContain('1. removal and undo: remember the screen → press "Remove Mug"');
    expect(planBrief(kept)).toContain("Two mugs.");
  });
  it("names a check after what it expects when the planner copied the whole request", () => {
    const request = "Build a shopping bag with quantity limits, removal, undo, subtotal, free shipping threshold and empty state";
    const kept = readPlan(JSON.stringify({ samples: "", checks: [{ requirement: request, steps: [step("press", "Remove"), step("expect_text", "Bag is empty")] }] }), request);
    expect(kept!.checks[0].requirement).toBe("press Remove, then Bag is empty");
  });
  it("does without a plan when there is nothing usable", () => {
    expect(plan()).toBeUndefined();
    expect(readPlan("not JSON", "x")).toBeUndefined();
    expect(readPlan("null", "x")).toBeUndefined();
  });
  it("plans only for components people use", () => {
    expect(needsPlan("Select multiple order items and confirm locally")).toBe(true);
    expect(needsPlan("Build a responsive revenue card showing $42,000 and a positive monthly change. Reuse StatusBadge for the change.")).toBe(false);
  });
});

describe("separate reviewer", () => {
  const main = { apiKey: "main", model: "builder", baseUrl: "https://one.test/v1" };
  it("is its own model with its own key, and the main one without it", () => {
    expect(resolveReviewer(main)).toMatchObject({ model: "builder" });
    expect(resolveReviewer({ ...main, reviewer: { model: "judge" } })).toMatchObject({ model: "judge", apiKey: "main", remaining: [] });
    expect(resolveReviewer({ ...main, reviewer: { model: "judge", baseUrl: "https://two.test/v1", apiKey: "own" } })).toMatchObject({ apiKey: "own", baseUrl: "https://two.test/v1" });
    expect(() => resolveReviewer({ ...main, reviewer: { model: "judge", baseUrl: "https://two.test/v1" } })).toThrow(/own key/);
  });
});

it("deduplicates identical browser scenarios and changes an invalid deterministic plan retry", async () => {
  const { makePlan } = await import("../src/compose/plan");
  const check = { requirement: "undo", steps: [{ do: "press", target: "Undo" }, { do: "expect_text", target: "Back" }] };
  const { body } = stub(answer({ checks: [] }), answer({ checks: [check, check] }));
  const plan = await makePlan(resolveProvider({ apiKey: "k" })!, "undo");
  expect(plan?.checks).toHaveLength(1);
  expect(body(1).messages[0].content).toContain("No valid checks");
  expect(body(0).messages[0].content).not.toContain("No valid checks");
});

it("counts schema retries against a shared request budget", async () => {
  const { mock } = stub(refuse("Unsupported response_format"));
  const provider = resolveProvider({ apiKey: "k" })!;
  provider.budget = { remaining: 1 };
  expect(await chat(provider, [], true)).toMatchObject({ ok: false, status: 409 });
  expect(mock).toHaveBeenCalledTimes(1);
});

it("preserves state for row validation and checkout repairs", async () => {
  const { formGuidance } = await import("../src/compose/guidance");
  expect(formGuidance("per-item quantities and reasons")).toContain("...r, ...patch");
  expect(formGuidance("checkout wizard")).toContain("before advancing");
  expect(formGuidance("revenue card")).toBe("");
});

it("enforces the shared deadline before inference and isolates usage callbacks", async () => {
  const event = vi.fn(() => { throw Error("observer failed"); });
  const provider = resolveProvider({ apiKey: "private", model: "writer" })!;
  provider.budget = { remaining: 3, deadline: Date.now() - 1, requestId: "job", report: event };
  const { mock } = stub(new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }],
    usage: { prompt_tokens: 31, completion_tokens: 12 } })));
  expect(await chat(provider, [], false)).toMatchObject({ ok: false, error: expect.stringContaining("deadline") });
  expect(mock).not.toHaveBeenCalled();
  provider.budget.deadline = Date.now() + 5000;
  expect(await chat(provider, [{ role: "user", content: "confidential" }], { name: "plan", schema: {} })).toMatchObject({ ok:true });
  expect(event).toHaveBeenCalledWith(expect.objectContaining({ requestId: "job", model: "writer", stage: "plan", ms: expect.any(Number), status: 200, input: 31, output: 12 }));
});

it("keeps the positive email scenario with its prerequisites and preserves negative tests", () => {
  const press = { do:"press", target:"Invite" };
  const expectText = { do:"expect_text", target:"Email sent successfully" };
  const steps = [press,expectText];
  const valid = [{do:"fill",target:"Email",value:"a@example.org"}, ...steps];
  const invalid = [press,{do:"expect_text",target:"Invalid email"}];
  const raw = JSON.stringify({checks:[steps,steps,valid,invalid].map(steps=>({requirement:"Invite",steps}))});
  const request = "Invite by email on valid submission";
  const plan = readPlan(raw, request);
  expect(plan?.checks.map(c=>c.steps.length)).toEqual([3,2]);
  expect(readPlan(raw,request+" with prefilled email")?.checks).toHaveLength(3);
});

it("negotiates sampling once per endpoint without disabling structured responses", async () => {
  const {body,mock} = stub(refuse("temperature is deprecated for this model"), answer("{}"), answer("{}"), answer("{}"));
  const config = {apiKey:"k",model:"example"};
  await chat(resolveProvider(config)!, [], true);
  await chat(resolveProvider(config)!, [], true);
  await chat(resolveProvider({...config,model:"different"})!, [], true);
  expect(mock).toHaveBeenCalledTimes(4);
  expect(body(0).temperature).toBeDefined();
  for(const index of [1,2]){
    expect(body(index).temperature).toBeUndefined();
    expect(body(index).response_format.type).toBe("json_schema");
  }
  expect(body(3).temperature).toBeDefined();
});

it("preserves the model call budget when negotiating unsupported options",async()=>{
  const {mock}=stub(refuse("unsupported temperature"));
  const provider=resolveProvider({apiKey:"k",model:"any"})!;
  provider.budget={remaining:1};
  expect(await chat(provider,[],true)).toMatchObject({ok:false,status:409});
  expect(mock).toHaveBeenCalledTimes(1);
});

it("retries an empty length-limited plan once without treating it as a provider outage",async()=>{
  const {makePlan}=await import("../src/compose/plan");
  const check={requirement:"undo",steps:[{do:"press",target:"Undo"},{do:"expect_text",target:"Restored"}]};
  const {body,mock}=stub(answer("", "length"),answer({checks:[check]}));
  const p=resolveProvider({apiKey:"key",model:"one",fallbacks:[{model:"two"}]})!;
  expect((await makePlan(p,"undo"))?.checks).toHaveLength(1);
  expect(mock).toHaveBeenCalledTimes(2);
  expect(body(1)).toMatchObject({model:"one",max_completion_tokens:4000});
});

it("rejects contradictory expectations after identical actions", () => {
  const checks = ["expect_text","expect_no_text"].map(action => ({
    requirement:"filter", steps:[{do:"press",target:"Filter"},{do:action,target:"Row"}]
  }));
  expect(readPlan(JSON.stringify({checks}),"filter")).toBeUndefined();
});

it("uses native messages only for the direct Anthropic endpoint and excludes reasoning blocks", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    content:[{type:"thinking",thinking:"private"},{type:"text",text:"{}"}],stop_reason:"max_tokens",
    usage:{input_tokens:10,output_tokens:12}
  })));
  vi.stubGlobal("fetch",fetch);
  const provider = resolveProvider({apiKey:"test",model:"arbitrary",baseUrl:"https://api.anthropic.com/v1"})!;
  const report=vi.fn();
  provider.budget={remaining:1,requestId:"a",report};
  expect(await chat(provider,[{role:"system",content:"rules"},{role:"user",content:"request"}],false))
    .toEqual({ok:true,content:"{}",truncated:true});
  expect(fetch.mock.calls[0][0]).toBe("https://api.anthropic.com/v1/messages");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({system:"rules",thinking:{type:"disabled"},messages:[{role:"user",content:"request"}]});
  expect(report.mock.calls[0][0]).toMatchObject({input:10,output:12,truncated:true});
});

it("asks every kind of model for the format of the answer, the native Anthropic endpoint too", async () => {
  const schemaOf = (b: { response_format?: { json_schema?: { schema: unknown } }; output_config?: { format?: { schema: unknown } } }) =>
    b.response_format?.json_schema?.schema ?? b.output_config?.format?.schema;
  for (const baseUrl of ["https://api.anthropic.com/v1", "https://llm.test/v1"]) {
    const native = baseUrl.includes("anthropic");
    const said = (value: unknown) => (native ? Response.json({ content: [{ type: "text", text: JSON.stringify(value) }], stop_reason: "end_turn" }) : answer(value));
    const { body } = stub(said({ verdict: "approve", issues: [] }));
    const provider = resolveProvider({ apiKey: "test", model: "format-" + native, baseUrl })!;
    expect(await reviewChange(provider, { request: "x", file: "A.tsx", diff: "+a", rules: "" })).toEqual({ verdict: "approve", issues: [] });
    expect(schemaOf(body(0))).toMatchObject({ required: ["verdict", "issues"], properties: { issues: { items: { required: ["severity", "message"] } } } });
  }
});

describe("review of a change that type-checks", () => {
  const error = (message: string) => ({ severity: "error", message });
  const run = async (typed: boolean, ...messages: string[]) => {
    const { body } = stub(answer({ verdict: "revise", issues: messages.map(error) }));
    const result = await reviewChange(resolveProvider({ apiKey: "k", model: "typed" })!, { request: "x", file: "A.tsx", diff: "+a", rules: "", typed });
    return { result, system: body(0).messages[0].content as string };
  };
  const prop = "`Alert` from acme does not support a `title` prop, so it will fail TypeScript checking.";
  const dead = "The menu items have no onClick handlers, so they do nothing.";
  it("isn't blocked by what the compiler has answered, and still says it", async () => {
    const { result, system } = await run(true, prop);
    expect(result).toEqual({ verdict: "approve", issues: [{ severity: "warning", message: prop }] });
    expect(system).toContain("already parses and type-checks");
  });
  it("is still blocked by what the compiler can't see", async () => {
    expect((await run(true, prop, dead)).result).toEqual({ verdict: "revise", issues: [{ severity: "warning", message: prop }, error(dead)] });
  });
  it("is asked once to decide when it wants changes and names only warnings", async () => {
    const vague = () => answer({ verdict: "revise", issues: [{ severity: "warning", message: "Consider useMemo." }] });
    const review = () => reviewChange(resolveProvider({ apiKey: "k", model: "vague" })!, { request: "x", file: "A.tsx", diff: "+a", rules: "", typed: true });
    const { body } = stub(vague(), answer({ verdict: "approve", issues: [{ severity: "warning", message: "Consider useMemo." }] }));
    expect(await review()).toEqual({ verdict: "approve", issues: [{ severity: "warning", message: "Consider useMemo." }] });
    expect(body(1).messages[0].content).toContain("named only warnings");
    // It stays with it: then it blocks.
    const again = stub(vague(), vague());
    expect(await review()).toMatchObject({ verdict: "revise", issues: [{ severity: "error" }, { severity: "warning" }] });
    expect(again.mock).toHaveBeenCalledTimes(2);
  });
  it("is blocked by both when no type check ran", async () => {
    const { result, system } = await run(false, prop);
    expect(result.verdict).toBe("revise");
    expect(system).not.toContain("already parses");
  });
  it.each([
    "The diff uses React.ChangeEvent without importing React; with strict TypeScript this may not resolve.",
    "`handleOpen` is typed with `React.MouseEvent`, but `React` is not imported.",
    "Form.Item does not accept an htmlFor prop.",
    "role is not a valid Dialog.Root prop.",
  ])("counts as answered: %s", (message) => expect(compilerSettles(message)).toBe(true));
  it.each([
    dead,
    "The dialog does not have a close button.",
    "The switch does not support keyboard use.",
    "The menu does not have an aria-label prop, so it has no name.",
    "The menu is never closed after choosing an item.",
    "The new state is never included in the submit flow.",
    "The Remove action does not work when the list is empty.",
    "The important message is not announced to screen readers.",
  ])("can still block: %s", (message) => expect(compilerSettles(message)).toBe(false));
});

it("reads JSON in a code fence, and only when that's the whole answer", async () => {
  const send = async (text: string, name: string) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ message: { content: text } }] })));
    const reply = await chat(resolveProvider({ apiKey: "test", model: name })!, [], false);
    return reply.ok && reply.content;
  };
  expect(await send('```json\n{"a":"`b`"}\n```\n', "fence-1")).toBe('{"a":"`b`"}');
  expect(await send('```\n{"a":1}\n```', "fence-2")).toBe('{"a":1}');
  expect(await send('Here:\n```json\n{}\n```', "fence-3")).toContain("Here:");
  expect(await send('{"a":"```json\\n1\\n```"}', "fence-4")).toBe('{"a":"```json\\n1\\n```"}');
});

it("bounds output against configured context and fails closed when full", async () => {
  const {body,mock}=stub(answer({}));
  const p=resolveProvider({apiKey:"test",model:"arbitrary",contextWindow:1024})!;
  await chat(p,[],false,5000);
  expect(body(0).max_completion_tokens).toBeLessThan(1024);
  expect(await chat(p,[{role:"user",content:"x".repeat(4000)}],false)).toMatchObject({ok:false,status:422});
  expect(mock).toHaveBeenCalledTimes(1);
});

it("negotiates unsupported thinking without leaking native credentials to compatible proxies", async () => {
  const { body, mock } = stub(
    refuse("Unsupported thinking configuration"),
    Response.json({ content: [{type:"text",text:"{}"}],stop_reason:"end_turn" }),
    answer({})
  );
  const p=resolveProvider({apiKey:"native",model:"any",baseUrl:"https://api.anthropic.com/v1",reasoning:"medium"})!;
  expect(await chat(p,[{role:"user",content:"request"}],false)).toMatchObject({ok:true});
  expect(body(0)).toMatchObject({thinking:{type:"adaptive"},output_config:{effort:"medium"}});
  expect(body(1).thinking).toBeUndefined();
  const proxy=resolveProvider({apiKey:"proxy",model:"any",baseUrl:"https://api.anthropic.com.example.org/v1"})!;
  await chat(proxy,[],false);
  expect(mock.mock.calls[2][0]).toBe("https://api.anthropic.com.example.org/v1/chat/completions");
  expect(mock.mock.calls[2][1]?.headers).toMatchObject({Authorization:"Bearer proxy"});
  expect(mock.mock.calls[2][1]?.headers).not.toHaveProperty("x-api-key");
});

it("limits plan keys to safe navigation and rejects conflicting checkbox assertions", () => {
  const check = (...steps: {do:string; target:string}[]) => ({requirement:"dismiss",steps});
  const press = {do:"key",target:"Escape"};
  const gone = {do:"expect_no_text",target:"Dialog"};
  const parse = (...checks: unknown[])=>readPlan(JSON.stringify({checks}),"dismiss");
  expect(parse(check(press,gone))?.checks).toHaveLength(1);
  expect(parse(check({...press,target:"Control+L"},gone))).toBeUndefined();
  expect(parse(check(press,{do:"expect_checked",target:"Admin"}),check(press,{do:"expect_unchecked",target:"Admin"}))).toBeUndefined();
});

it("requests a better ordering assertion before generating code and preserves all scenarios", async () => {
  const {makePlan}=await import("../src/compose/plan");
  const sort={do:"press",target:"Sort"};
  const weak={requirement:"sortable",steps:[sort,{do:"expect_text",target:"A"}]};
  const strong={requirement:"sortable",steps:[sort,{do:"expect_before",target:"A",value:"B"}]};
  const extra={requirement:"invoice",steps:[{do:"expect_text",target:"Invoice"}]};
  const p=resolveProvider({apiKey:"test"})!;
  const {body}=stub(answer({checks:[weak,extra]}),answer({checks:[strong,extra]}));
  expect((await makePlan(p,"sortable invoice"))?.checks).toHaveLength(2);
  expect(body(1).messages.at(-1).content).toContain("expect_before");
  stub(answer({checks:[weak,extra]}),answer({checks:[strong]}));
  expect(await makePlan(p,"sortable invoice")).toBeUndefined();
});

it("rejects money checks on nonmonetary metrics and option-only checks",async()=>{
  const {planProblem}=await import("../src/compose/plan");
  const change={do:"choose",target:"Mode",value:"Counts"};
  for(const end of [{do:"expect_amount_change"},{do:"expect_text",target:"Counts"}]){
    const p=readPlan(JSON.stringify({checks:[{requirement:"count switch",steps:[change,end]}]}),"count switch")!;
    expect(planProblem(p,"count switch")).toBeTruthy();
  }
});

it("distinguishes accessible names, visible outputs and input echoes", async () => {
  const {planProblem}=await import("../src/compose/plan");
  const read=(steps:unknown[])=>readPlan(JSON.stringify({checks:[{requirement:"email",steps}]}),"email");
  const name={do:"expect_name",target:"Email",value:"textbox"};
  expect(read([name])?.checks).toHaveLength(1);
  expect(read([{...name,value:"script"}])).toBeUndefined();
  const echo=read([{do:"fill",target:"Email",value:"a@example.org"},{do:"expect_text",target:"a@example.org"}])!;
  expect(planProblem(echo,"email")).toContain("echo");
  expect(planProblem(echo,"live preview of email")).toBeUndefined();
});

it("repairs invented image semantics at planning time without dropping the badge requirement", async () => {
  const {makePlan,planProblem}=await import("../src/compose/plan");
  const requirement="overdue StatusBadge";
  const badge={requirement,steps:[{do:"expect_name",target:"Overdue",value:"img"}]};
  const text={requirement,steps:[{do:"expect_text",target:"Overdue",value:""}]};
  const {body}=stub(answer({checks:[badge]}),answer({checks:[text]}));
  const plan=await makePlan(resolveProvider({apiKey:"test"})!,requirement);
  expect(body(1).messages.at(-1).content).toContain("image role");
  expect(plan?.checks).toEqual([text]);
  const image=readPlan(JSON.stringify({checks:[badge]}),requirement+" icon")!;
  expect(planProblem(image,requirement+" icon")).toBeUndefined();
});

it("rejects inconsistent chart-table roles but permits an explicit matrix", async () => {
  const {planProblem}=await import("../src/compose/plan");
  const header=(value:string,target="Jan")=>({requirement:"chart",steps:[{do:"expect_name",target,value}]});
  const problem=(checks:unknown[],req="chart with equivalent table")=>planProblem(readPlan(JSON.stringify({checks}),req)!,req);
  const conflict=[header("columnheader"),header("rowheader")];
  expect(problem(conflict)).toContain("header axes");
  expect(problem(conflict,"chart with matrix table")).toBeUndefined();
  expect(problem([header("gridcell")])).toContain("gridcell");
  expect(problem([header("columnheader","Month"),header("rowheader")])).toBeUndefined();
});

describe("browser failures that return after review", () => {
  it("counts distinct review rounds, keeps exact values and resets on progress", async () => {
    const {createReviewHistory}=await import("../src/compose/feedback");
    const history=createReviewHistory();
    const failure=["Missing row 2","Expected 10"];
    expect(history.failed(failure)).toBe(false);
    history.blocked(["A","B"]);
    expect(history.failed([...failure].reverse())).toBe(false);
    expect(history.guidance()).toContain("Missing row 2");
    expect(history.guidance()).toContain("A");
    expect(history.failed(failure)).toBe(false);
    history.blocked(["B"]);
    expect(history.failed(failure)).toBe(false);
    history.blocked(["B"]);
    expect(history.failed(["Missing row 3","Expected 10"])).toBe(false);
    expect(history.failed(failure)).toBe(true);
    expect(createReviewHistory().failed(failure)).toBe(false);
  });
});

it("does not accept a revised plan that collapses two paths under one label", async () => {
  const {makePlan}=await import("../src/compose/plan");
  const weak={requirement:"filter",steps:[{do:"choose",target:"Type",value:"Open"},{do:"expect_text",target:"Open"}]};
  const other={requirement:"filter",steps:[{do:"press",target:"Clear"},{do:"expect_text",target:"All results"}]};
  stub(answer({checks:[weak,other]}),answer({checks:[other]}));
  expect(await makePlan(resolveProvider({apiKey:"test"})!,"filter")).toBeUndefined();
});

it("keeps initial content distinct from evidence of an action", async () => {
  const {planProblem} = await import("../src/compose/plan");
  const initial = {do:"expect_static_text", target:"12 units"};
  const press = {do:"press", target:"Refresh"};
  const parse = (...steps: unknown[]) => readPlan(JSON.stringify({checks:[{requirement:"units", steps}]}), "units");
  expect(planProblem(parse(initial)!, "units")).toBeUndefined();
  expect(planProblem(parse(press, initial)!, "units")).toContain("static");
  expect(parse(initial, {...initial, do:"expect_no_text"})).toBeUndefined();
});

it("requires numeric evidence for an interactive monetary total", async () => {
  const {planProblem} = await import("../src/compose/plan");
  const problem = (effect: unknown) => planProblem(readPlan(JSON.stringify({checks:[{
    requirement:"cart total", steps:[{do:"press",target:"Remove"}, effect, {do:"expect_no_text",target:"Mug"}]
  }]}), "cart total")!, "cart total");
  expect(problem({do:"expect_text",target:"Cart total"})).toContain("calculated total");
  expect(problem({do:"expect_replace",target:"$20",value:"$15"})).toBeUndefined();
});

it("rejects contradictory initial outcomes but allows proven retained filter matches", async () => {
  const {planProblem} = await import("../src/compose/plan");
  const step = (doStep:string, target:string, value="") => ({do:doStep,target,value});
  const check = (...steps:unknown[]) => planProblem(readPlan(JSON.stringify({checks:[
    {requirement:"filter",steps:[step("expect_static_text","Milk"),step("expect_no_text","Tea")]},
    {requirement:"filter",steps:[step("press","Apply"),...steps]}
  ]}),"filter")!,"filter");
  expect(check(step("expect_text","Milk"))).toContain("duplicates");
  expect(check(step("expect_no_text","Tea"))).toContain("absent");
  expect(check(step("expect_replace","Tea","Milk"))).toContain("conflicts");
  expect(check(step("expect_no_text","Bread"),step("expect_text","Milk"))).toBeUndefined();
});

describe("planning checks", () => {
  const step = (to: string, target = "", value = "", within = "") => ({ do: to, target, value, within });
  const read = (request: string, samples: string, ...steps: unknown[]) => readPlan(JSON.stringify({ samples, checks: [{ requirement: request, steps }] }), request);

  it("works out totals itself", () => {
    expect(calculate("Subtotal: {=25*1+40*1+8*2:2}")).toBe("Subtotal: 81.00");
    expect(calculate("${=(120000-100000)*0.5:,}, {=-3+10/4}, {=1.005*100:2}")).toBe("$10,000, -0.5, 100.50");
    expect(calculate('{"role":"admin"} {x}')).toBe('{"role":"admin"} {x}');
    for (const bad of ["{=1+}", "{=alert(1)}", "{=1/0}", "{=(1+2}", "{=1 2}", "{=}"]) expect(calculate(bad)).toBeUndefined();
    const plan = read("subtotal", "Scarf 25.00 x1.", step("press", "More"), step("expect_replace", "Subtotal: {=25*1:2}", "Subtotal: {=25*2:2}"))!;
    expect(plan.checks[0].steps[1]).toMatchObject({ target: "Subtotal: 25.00", value: "Subtotal: 50.00" });
    expect(planAdvice(plan, "subtotal")).toBeUndefined();
    const dropped: string[] = [];
    expect(readPlan(JSON.stringify({ checks: [{ requirement: "subtotal", steps: [step("expect_text", "{=a}")] }] }), "subtotal", dropped)).toBeUndefined();
    expect(dropped[0]).toContain("{=…}");
  });

  it("asks for sums it can't trace and for the row that changes", () => {
    expect(planAdvice(read("subtotal", "Scarf 25.00 x1, socks 8.00 x2.", step("press", "More"), step("expect_replace", "Subtotal: 33.00", "Subtotal: 58.00"))!, "subtotal")).toContain("33.00, 58.00 is not on the screen or in the samples");
    const jobs = (within: string) => planAdvice(read("retry", "Lint (passed), Unit tests (failed).", step("press", "Retry", "", within), step("expect_text", "passed", "", within))!, "retry");
    expect(jobs("")).toContain("Set within");
    expect(jobs("Unit tests")).toBeUndefined();
  });

  it("refuses impossible steps before anything is built", () => {
    const problem = (request: string, ...steps: unknown[]) => planProblem(read(request, "", ...steps)!, request);
    expect(problem("limit", step("expect_disabled", "Seat B1"), step("press", "Seat B1"), step("expect_text", "Taken"))).toContain("impossible");
    expect(problem("limit", step("expect_disabled", "Pay"), step("fill", "Name", "Ana"), step("press", "Pay"), step("expect_text", "Paid"))).toBeUndefined();
    expect(problem("limit", step("expect_disabled", "Retry", "", "Deploy"), step("press", "Retry", "", "Build"), step("expect_text", "Done", "", "Build"))).toBeUndefined();
    expect(problem("mixed state", step("tick", "Paint"), step("expect_unchecked", "Home"))).toContain("expect_mixed");
    expect(problem("settings tabs", step("expect_name", "General", "button"))).toContain("role tab");
  });

  it("keeps to what was agreed, with a test that does something for each", async () => {
    const outline = { samples: "Two jobs.", behaviors: [{ requirement: "retry", outcome: "Retrying a failed job makes it pass.", interactive: true }, { requirement: "three columns", outcome: "Three columns.", interactive: false }] };
    const act = { requirement: "retry", steps: [step("press", "Retry"), step("expect_text", "Done")] };
    const look = { requirement: "retry", steps: [step("expect_static_text", "Retry")] };
    const columns = { requirement: "three columns", steps: [step("expect_name", "Job", "columnheader")] };
    const { body, mock } = stub(answer({ checks: [look, columns] }), answer({ checks: [act, columns] }));
    const plan = await makePlan(resolveProvider({ apiKey: "k" })!, "retry jobs in three columns", { outline, screen: '- button "Retry"' });
    expect(plan).toMatchObject({ samples: "Two jobs.", checks: [{ requirement: "retry" }, { requirement: "three columns" }] });
    expect(plan?.missing).toBeUndefined();
    expect(mock).toHaveBeenCalledTimes(2);
    expect(body(0).messages[1].content).toContain("Retrying a failed job makes it pass.");
    // Looking at the Retry button doesn't test it.
    expect(body(1).messages.at(-1).content).toContain("no test that does what they need: retry");
    stub(answer({ checks: [look, columns] }), answer({ checks: [columns] }), answer({ checks: [columns] }));
    expect((await makePlan(resolveProvider({ apiKey: "k" })!, "retry jobs in three columns", { outline, screen: "" }))?.missing).toEqual(["retry"]);
  });

  it("reads what must work, only as far as the request asks for it", async () => {
    const behavior = (requirement: string) => ({ requirement, outcome: "It works.", interactive: true });
    expect(readOutline(JSON.stringify({ samples: " One. ", behaviors: [behavior("undo"), behavior("Undo"), behavior("export to PDF"), { requirement: "removal" }] }), "bag with removal and undo"))
      .toEqual({ samples: "One.", behaviors: [behavior("undo")] });
    expect(readOutline('{"behaviors":[]}', "undo")).toBeUndefined();
    expect(readOutline("nonsense", "undo")).toBeUndefined();
    const { body, mock } = stub(answer({ behaviors: [] }), answer({ samples: "", behaviors: [behavior("undo")] }), answer({ behaviors: [] }));
    expect((await makeOutline(resolveProvider({ apiKey: "k" })!, "undo", []))?.behaviors).toHaveLength(1);
    expect(body(1).messages[0].content).toContain("word for word from the request.");
    // Then it is checked against its own data.
    expect(body(2).messages[1].content).toContain("1. undo: It works.");
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("speaks of what is on screen, not of code", () => {
    const outline = { samples: "", behaviors: [{ requirement: "status", outcome: 'The StatusBadge turns from "Pending" to "Done" in the Card.', interactive: true }] };
    expect(inPlainWords(outline, ["StatusBadge(children)", "Card(title)"]).behaviors[0].outcome).toBe('The status badge turns from "Pending" to "Done" in the Card.');
    expect(inPlainWords(outline, [])).toBe(outline);
  });

  it("puts a wrong example right without adding or dropping anything", () => {
    const outline = { samples: "", behaviors: [{ requirement: "move", outcome: 'Moving it down swaps it with the next one and says "Moved", and moving it down again puts it back.', interactive: true }, { requirement: "undo", outcome: "Undo brings it back.", interactive: true }] };
    const fixed = (...behaviors: unknown[]) => correctOutline(outline, JSON.stringify({ behaviors })).behaviors.map((b) => b.outcome);
    const wrong = ", and moving it down again puts it back";
    expect(fixed({ behavior: 1, walk: "", wrong, instead: "" })).toEqual(['Moving it down swaps it with the next one and says "Moved".', "Undo brings it back."]);
    expect(fixed({ behavior: 1, wrong: "puts it back", instead: "moves it on" })[0]).toMatch(/again moves it on\.$/);
    // A longer correction would bring new rules along, so the wrong part only goes.
    expect(fixed({ behavior: 1, wrong, instead: ", and moving it down again moves it on, but only for delivered stops" })[0]).toBe('Moving it down swaps it with the next one and says "Moved".');
    // No lost messages, no emptied behaviors, nothing that isn't there.
    const same = outline.behaviors.map((b) => b.outcome);
    expect(fixed({ behavior: 1, wrong: ' and says "Moved"', instead: "" })).toEqual(same);
    expect(fixed({ behavior: 2, wrong: "Undo brings it back.", instead: "" }, { behavior: 9, wrong: "x", instead: "" }, { behavior: 1, wrong: "not there", instead: "" }, null)).toEqual(same);
    expect(correctOutline(outline, "nonsense")).toBe(outline);
  });

  it("asks for the sum behind a percentage too", () => {
    const left = (value: string) => planAdvice(read("remaining amount", "Four at 25 percent.", step("fill", "Sales", "10"), step("expect_replace", "Remaining: 0%", value))!, "remaining amount", "Remaining: 0%");
    expect(left("Remaining: 35%")).toContain("not on the screen");
    expect(left("Remaining: {=100-25*3-10}%")).toBeUndefined();
  });

  it("tells the builder where each check looks", () => {
    expect(planBrief(read("retry", "", step("press", "Retry", "", "Unit tests"), step("expect_text", "Passed", "", "Unit tests"))!)).toContain('in "Unit tests", press "Retry"');
  });

  it("corrects a weak plan, and keeps the first one if the correction is worse", async () => {
    const weak = { samples: "Lint (passed), Unit tests (failed).", checks: [{ requirement: "retry", steps: [step("press", "Retry"), step("expect_text", "passed")] }] };
    const good = { ...weak, checks: [{ requirement: "retry", steps: [step("press", "Retry", "", "Unit tests"), step("expect_replace", "failed", "passed", "Unit tests")] }] };
    const { body, mock } = stub(answer(weak), answer(good));
    expect((await makePlan(resolveProvider({ apiKey: "k" })!, "retry jobs"))?.checks[0].steps[0].within).toBe("Unit tests");
    expect(body(1).messages.at(-1).content).toContain("Set within");
    expect(mock).toHaveBeenCalledTimes(2);
    stub(answer(weak), answer("nonsense"));
    expect((await makePlan(resolveProvider({ apiKey: "k" })!, "retry jobs"))?.checks[0].steps[1].target).toBe("passed");
  });
});

describe("the tester's evidence", () => {
  const does = { requirement: "undo", outcome: "Undo brings it back.", interactive: true };
  const trace = (changed: string, more: Partial<Trace["seen"][number]> = {}): Trace => ({ first: '- button "Undo"', seen: [{ said: 'press "Undo"', changed, screen: "- text: Done", ...more }] });
  const works = { verdict: "works", seen: "It came back.", quote: "Done", sums: [] };
  const verdict = (...args: Parameters<typeof audit>) => audit(...args).verdict;
  it("accepts only a change that is really there", () => {
    expect(verdict(does, works, trace("* - text: Done"))).toBe("works");
    expect(verdict(does, works, trace(""))).toBe("retry");
    // Focus alone is no result.
    expect(verdict(does, works, trace("* - focus is on: Undo"))).toBe("retry");
    expect(verdict(does, { ...works, quote: "Restored" }, trace("* - text: Done"))).toBe("retry");
    expect(verdict(does, { ...works, quote: "" }, trace("* - text: Done"))).toBe("retry");
    expect(verdict(does, undefined, trace("* - text: Done"))).toBe("retry");
    expect(verdict(does, works, { ...trace("* - text: Done"), stopped: true })).toBe("retry");
    // A disabled control is how something is refused.
    expect(verdict(does, works, trace("", { why: "it is disabled, so nothing can happen" }))).toBe("works");
  });
  it("recalculates every sum itself", () => {
    const sum = (expression: string, shown: string) => verdict(does, { ...works, sums: [{ expression, shown }] }, trace("* - text: Done"));
    expect(sum("25*2+40.5", "$90.50")).toBe("works");
    expect(sum("25*2+40.5", "$91.50")).toBe("broken");
    expect(sum("100.11+61.12", "161,23 €")).toBe("works");
    expect(sum("120000+98000", "-218000")).toBe("broken");
    // Times aren't sums.
    expect(sum("14:30+9", "11:30 PM")).toBe("works");
  });
  it("blames nothing on keys that went nowhere", () => {
    const nowhere = { why: "nothing has the focus, so the key goes nowhere" };
    expect(verdict(does, { ...works, verdict: "broken" }, trace("", nowhere))).toBe("retry");
    expect(verdict(does, { ...works, verdict: "broken" }, trace(""))).toBe("broken");
  });
  it("leaves only looks to a person", () => {
    const unseen = { ...works, verdict: "unseeable" };
    // A state is in the lines. One that is missing isn't a matter of looks.
    for (const outcome of ["The parent shows a mixed state.", "The button is disabled."]) expect(verdict({ ...does, outcome, interactive: false }, unseen, trace("* - text: Done"))).toBe("retry");
    expect(verdict({ ...does, interactive: false }, unseen, trace(""))).toBe("look");
    expect(verdict(does, unseen, trace("* - text: Done"))).toBe("retry");
  });
  it("counts a control that isn't there as refused only when it must not be possible", () => {
    const absent = trace("", { why: 'nothing named "Upgrade" in "Basic" is on screen' });
    expect(verdict({ ...does, outcome: "Upgrading to Basic does nothing." }, works, absent)).toBe("works");
    expect(verdict({ ...does, outcome: "The other group is not affected." }, works, absent)).toBe("retry");
    expect(verdict({ ...does, outcome: "Upgrading to Basic does nothing." }, { ...works, quote: "Refused" }, absent)).toBe("retry");
  });
  it("takes a quote without its brackets, but no made-up state", () => {
    const quoted = (quote: string) => verdict(does, { ...works, quote }, trace("* - x", { screen: '  - row [red background]: "Alan" [bold] | "41"' }));
    expect(quoted('row: "Alan" | "41"')).toBe("works");
    expect(quoted('* - row [red background]: "Alan"')).toBe("works");
    expect(quoted('row [green background]: "Alan"')).toBe("retry");
  });
  it("shows the whole screen, marks what is new and lists what is gone", () => {
    const before = '- checkbox "A" [checked]\n- list:\n  - listitem: "Fix"\n- text "1 left"';
    expect(changes(before, before)).toBe("");
    expect(changes(before, before.replace("[checked]", "[not checked]"))).toBe('* - checkbox "A" [not checked] (before: [checked])\n  - list:\n    - listitem: "Fix"\n  - text "1 left"');
    expect(changes('- textbox "B" [invalid]: contains "0"', '- textbox "B": contains "2"')).toBe('* - textbox "B": contains "2" (before: [invalid], contains "0")');
    // Two of the same name can't be told apart.
    expect(changes('- button "X"\n- button "X"', '- button "X" [disabled]')).toContain('gone: - button "X"');
    expect(changes(before, before.replace("1 left", "none"), true)).toBe('  (3 more lines stayed the same)\n* - text "none"\ngone: - text "1 left"');
    // The focus alone is no change.
    expect(isChange(changes(before, `${before}\n- focus is on: A`))).toBe(false);
    expect(isChange(changes(before, before.replace("1 left", "none")))).toBe(true);
    const long = (last: string) => `- list:\n${Array.from({ length: 90 }, (_, i) => `  - listitem: "${i}"`).join("\n")}\n- text "${last}"`;
    const folded = changes(long("a"), long("b"));
    expect(folded).toContain("(86 more lines stayed the same)");
    expect(folded).toContain('* - text "b"');
  });
});
