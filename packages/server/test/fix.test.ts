import { describe, expect, it } from "vitest";
import { applyFix, compare, evidence, fixMessages, pickTarget, staleReads, targetKey, type Judged, type Problem, type Tried } from "../src/compose/fix.js";

const CODE = `export default function Bag() {
  const [open, setOpen] = React.useState(false);
  return <div>
    <button type="button" onClick={() => setOpen(true)}>Bag</button>
    {open && <p>Bag is empty</p>}
  </div>;
}
`;
const answer = (...edits: [string, string][]) => JSON.stringify({ cause: "the handler", edits: edits.map(([before, after]) => ({ before, after })) });
const plan = (text: string): Problem => ({ id: "plan", label: "Tried", text });
const judged = (level: 1 | 2 | 3, ...problems: Problem[]): Judged => ({ name: "Bag", summary: "", code: CODE, level, problems });

describe("applyFix", () => {
  it("makes several edits at once, whatever the spacing", () => {
    const fixed = applyFix(CODE, answer(["setOpen(true)", "setOpen(!open)"], ["{open &&\n   <p>Bag is empty</p>}", "{open && <p>Empty</p>}"]));
    expect(fixed.ok && fixed.code).toContain("setOpen(!open)");
    expect(fixed.ok && fixed.code).toContain("<p>Empty</p>");
    expect(fixed.tried.cause).toBe("the handler");
  });
  it("keeps replacement text with $ as it is", () => {
    const fixed = applyFix(CODE, answer(["Bag is empty", "$& $1 $20"]));
    expect(fixed.ok && fixed.code).toContain("<p>$& $1 $20</p>");
  });
  it.each([
    ["changes nothing", answer(["setOpen(true)", "setOpen(true)"])],
    ["only moves spaces", answer(["{open && <p>", "{open  &&  <p>"])],
    ["isn't in the component", answer(["setClosed(true)", "x"])],
    ["is there more than once", answer(["setOpen", "x"])],
    ["overlaps", answer(["setOpen(true)", "a"], ["(true)}>Bag", "b"])],
    ["has no edits", answer()],
    ["isn't JSON", "sorry"],
    ["repeats the whole file", JSON.stringify({ code: CODE })],
  ])("refuses an answer that %s", (_, content) => expect(applyFix(CODE, content).ok).toBe(false));
});

describe("choosing where to go on", () => {
  it("prefers a draft that gets further, then one with fewer problems", () => {
    expect(compare(judged(2, plan("a"), plan("b")), judged(1, plan("c")))).toBe("better");
    expect(compare(judged(2, plan("a")), judged(3, plan("b")))).toBe("worse");
    expect(compare(judged(2, plan("a")), judged(2, plan("a"), plan("b")))).toBe("better");
    expect(compare(judged(2, plan("a")), judged(2, plan("a")))).toBe("worse");
    expect(compare(judged(2, plan("quantity is ignored")), judged(2, plan("undo is missing")))).toBe("moved");
  });
  it("counts getting further into a check as better, but not failing it in another way", () => {
    const at = (why: string, after: string) => judged(2, plan(`"quantities": ${why}, after: ${after}.`));
    const start = at('no field named "Hoodie quantity" could be found', 'tick "Hoodie"');
    expect(compare(at('"Invalid" isn\'t on screen', 'tick "Hoodie" → type "3" into "Hoodie quantity"'), start)).toBe("better");
    expect(compare(at("something else", 'tick "Hoodie"'), start)).toBe("worse");
  });
  it("fixes the names of several controls together", () => {
    const names = ["quantity", "reason"].map((n) => plan(`"${n}": no field named "Hoodie ${n}" could be found, after: tick "Hoodie".`));
    expect(pickTarget([names[0], plan('"undo": "Back" isn\'t on screen.'), names[1]], new Map())).toEqual(names);
  });
  it("takes one failure at a time and turns to another when it doesn't help", () => {
    const problems = [plan("undo is missing"), plan("quantity is ignored"), { id: "types", label: "Types", text: "x" }, { id: "types", label: "Types", text: "y" }];
    const tried = new Map<string, Tried[]>();
    const first = pickTarget(problems, tried);
    expect(first.map((p) => p.text)).toEqual(["x", "y"]);
    tried.set(targetKey(first), [{ cause: "", change: "" }]);
    expect(pickTarget(problems, tried).map((p) => p.text)).toEqual(["undo is missing"]);
  });
});

it("notices a handler that reads state it has just set, also through a value made from it", () => {
  const pick = (body: string) => `export default function Pick() {
  const [color, setColor] = useState("Red");
  const [note, setNote] = useState("");
  const gone = color === "Blue";
  const change = (value: string) => { ${body} };
  return <select onChange={(e) => change(e.target.value)}><option>{note}</option></select>;
}`;
  expect(staleReads(pick('setColor(value); if (gone) setNote("Not available");'), "Pick.tsx")[0]).toContain("Line 5 reads gone right after color was set");
  expect(staleReads(pick('setColor(value); setNote(value === "Blue" ? "Not available" : "");'), "Pick.tsx")).toEqual([]);
  expect(staleReads(pick("if (gone) return; setColor(value);"), "Pick.tsx")).toEqual([]);
  expect(staleReads(pick('setColor(value); const gone = value === "Blue"; if (gone) setNote("x");'), "Pick.tsx")).toEqual([]);
});

it("says where a missing text is and when it shows, and what was tried", () => {
  const problem = '"empty state": "Bag is empty" isn\'t on screen, after: press "Bag" → press "Remove Mug".';
  const found = evidence(problem, CODE, "Bag.tsx");
  expect(found).toContain('"Bag is empty" is on line 5');
  expect(found).toContain("only shown while: open");
  expect(found).toContain('"Remove Mug" isn\'t written anywhere');
  const late = evidence('"x": "Not available" isn\'t on screen, after: choose "M" in "Size" → choose "Blue" in "Color".', `export default function Pick() {
  const add = () => { setNote("Not available"); };
  return <button type="button" onClick={add}>Add</button>;
}`, "Pick.tsx");
  expect(late).toContain("inside add, which only runs from onClick on line 3");
  const silent = evidence('"required address": "Enter your address" isn\'t on screen, after: press "Next".', `export default function Pick() {
  const next = () => { if (!address.trim()) return; setStep(1); };
  return <div><button type="button" onClick={next}>Next</button><button type="button" onClick={() => back()}>Back</button></div>;
}`, "Pick.tsx");
  expect(silent).toContain("has to appear as the reaction to the last step");
  expect(silent).toContain("Add a new state for the message");
  expect(evidence('"quantity": "Too many" isn\'t on screen, after: press "Bag" → type "9" into "Quantity".', CODE, "Bag.tsx")).toContain("work the message out from that value");
  expect(silent).toContain('Pressing "Next" (line 3) runs this:\nnext = () => { if (!address.trim()) return;');
  expect(late).not.toContain('- " in "');
  const messages = fixMessages(judged(2, plan(problem)), [plan(problem)], { request: "a bag", brief: "", file: "Bag.tsx", tried: [{ cause: "wrong state", change: "x" }], note: "" });
  expect(messages[1].content).toContain("Already tried, and it didn't work");
  expect(messages[1].content).toContain("wrong state");
});

it("follows a validation back to what a person does, and says when the last step doesn't", () => {
  const form = (change: string, body = "") => `export default function Returns() {
  const validateItem = (id: string) => { if (qty > 2) setErrors({ [id]: "Invalid quantity" }); };
  const change = (value: string) => { setQty(Number(value)); ${change} };
  function confirm() { ["a"].forEach((id) => validateItem(id)); }
  ${body}
  return <div><input value={qty} onChange={(e) => change(e.target.value)} /><button type="button" onClick={confirm}>Confirm</button></div>;
}`;
  const problem = '"quantities": "Invalid quantity" isn\'t on screen, after: tick "Hoodie" → type "3" into "Hoodie quantity".';
  const silent = evidence(problem, form(""), "Returns.tsx");
  expect(silent).toContain("inside validateItem, called by confirm, which only runs from onClick on line 6");
  expect(silent).toContain('The last step was to type "3" into "Hoodie quantity", which doesn\'t run it');
  expect(evidence(problem, form("validateItem('a');"), "Returns.tsx")).not.toContain("doesn't run it");
  expect(evidence(problem, form("", "validateItem('a');"), "Returns.tsx")).not.toContain("only runs from");
});

it("gives a fix the project's rules, and advice about names only when names are the failure", () => {
  const ask = (p: Problem) => fixMessages(judged(2, p), [p], { request: "a bag", brief: "", file: "Bag.tsx", tried: [], note: "", project: "Always use Panel." });
  const name = "never typed in for every item";
  expect(ask(plan('"undo": "Back" isn\'t on screen.'))[1].content).toContain("Always use Panel.");
  expect(ask(plan('"undo": "Back" isn\'t on screen.'))[0].content).not.toContain(name);
  expect(ask(plan('"quantity": no field named "Mug quantity" could be found.'))[0].content).toContain(name);
  const gone = 'Behavior: once "Bag is empty" is shown, the fields are gone, so nobody can correct the entry, after: press "Bag".';
  expect(ask({ id: "layout", label: "Chromium", text: gone })[1].content).toContain("only shown while: open");
});
