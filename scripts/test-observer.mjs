// Runs the tester in a real browser, with scripted answers instead of a model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { verifyVisual } from "../packages/server/dist/compose/visual.js";
import { createObserver } from "../packages/server/dist/compose/observer.js";
import { resolveProvider } from "../packages/server/dist/handler.js";

const root = fs.mkdtempSync(path.resolve(".pe-observer-"));
fs.mkdirSync(path.join(root, "src"));
try {
  const visual = (code, tester) => verifyVisual(root, path.join(root, "src/Used.tsx"), code, new Map(), "", "account", [], tester);
  const sheet = style => `import {useRef} from "react";\nexport default function Used(){const d=useRef<HTMLDialogElement>(null);return <div><button type="button" onClick={()=>d.current?.showModal()}>Delete account</button><dialog ref={d} aria-label="Sure?" style={{${style}}}><button type="button" onClick={()=>d.current?.close()}>Cancel</button></dialog></div>}`;
  // The tester uses the running component. What it says only counts with a real change behind it.
  const provider = resolveProvider({ apiKey: "k", model: "m" });
  const tryIt = async (code, behaviors, script, look) => {
    const asked = [];
    const before = globalThis.fetch;
    globalThis.fetch = async (_, init) => {
      const body = JSON.parse(init.body);
      const kind = body.response_format.json_schema.name;
      asked.push([kind, body.messages]);
      const next = script[kind]?.shift();
      return Response.json({ choices: [{ message: { content: JSON.stringify(next ?? {}) } }] });
    };
    try {
      const tester = look ?? createObserver(provider, "a request", { samples: "", behaviors });
      const check = await visual(code, tester);
      return { asked, tester, kinds: asked.map(([k]) => k), check };
    } finally { globalThis.fetch = before; }
  };
  const does = (requirement, interactive = true) => ({ requirement, outcome: `${requirement} works.`, interactive });
  const at = (act, name, value = "", row = "") => ({ do: act, name, value, row });
  const trials = (...all) => ({ trials: all.map((steps, i) => ({ behavior: i + 1, steps })) });
  const says = (verdict, quote, more = {}) => ({ verdicts: [{ behavior: 1, expected: "", sums: [], seen: `it ${verdict}`, step: 1, quote, verdict, ...more }] });
  const counting = by => `import {useState} from "react";\nexport default function Used(){const [n,set]=useState(1);return <div><p>Count: {n}</p><button type="button" onClick={()=>set(n+${by})}>More</button></div>}`;
  const more = trials([at("press", "More")]);
  let t = await tryIt(counting(1), [does("count")], { trials: [more], verdicts: [says("works", "Count: 2")] });
  assert.deepEqual(t.check.findings, [{ requirement: "count", verdict: "works", why: "it works", steps: ['press "More"'] }]);
  assert.match(t.asked[0][1][1].content, /button "More"/);
  assert.match(t.asked[1][1][1].content, /\* - text "Count: 2"/);
  // It never sees the code.
  assert.ok(!JSON.stringify(t.asked).includes("useState"));
  // The same thing on screen isn't judged twice, so its verdict can't change. Something else is.
  const same = await tryIt(counting(1).replace("<div>", "<div data-x>"), null, {}, t.tester);
  assert.deepEqual([same.asked.length, same.check.findings[0].verdict], [0, "works"]);
  const other = await tryIt(counting(2), null, { verdicts: [says("broken", "Count: 3")], claim: [{ reasoning: "", quote: "Count: 3", verdict: "true" }] }, t.tester);
  assert.deepEqual([other.kinds, other.check.findings[0].verdict], [["verdicts", "claim"], "broken"]);
  // Saying it works isn't enough: a control that does nothing is tried again, and then it's unsure.
  const inert = counting(0);
  t = await tryIt(inert, [does("count")], { trials: [more, more], verdicts: [says("works", "Count: 1"), says("works", "Count: 1")] });
  assert.equal(t.check.findings[0].verdict, "unsure");
  assert.match(t.asked[2][1][1].content, /No step changed anything/);
  // A fault stands unless it is proven false with something that is on screen.
  const fault = async (...claims) => (await tryIt(counting(2), [does("count")], { trials: [more, more], verdicts: [says("broken", "Count: 3"), says("works", "Count: 3")], claim: claims })).check.findings[0].verdict;
  assert.equal(await fault({ reasoning: "", quote: "Count: 3", verdict: "true" }), "broken");
  assert.equal(await fault({ reasoning: "", quote: "Count: 3", verdict: "unclear" }), "broken");
  assert.equal(await fault({ reasoning: "", quote: "Count: 2", verdict: "false" }), "broken");
  assert.equal(await fault(undefined), "broken");
  assert.equal(await fault({ reasoning: "", quote: "Count: 3", verdict: "false" }), "works");
  // Without any answer nothing is approved.
  assert.equal((await tryIt(counting(1), [does("count")], {})).check.findings[0].verdict, "unsure");
  // Names: exact, in the right row, and never a guess between several.
  const people = `import {useState} from "react";\nexport default function Used(){const [gone,set]=useState("");return <ul>{["Ana","Ben","Cy"].filter(p=>p!==gone).map(p=><li key={p}><span>{p}</span> <button type="button" onClick={()=>set(p)}>Remove</button><input type="checkbox" aria-label={"Owner "+p} defaultChecked/></li>)}</ul>}`;
  const mixed = [at("press", "Remove", "", "Ben"), at("press", "Owner Ana"), at("press", "Owner"), at("press", "Nobody")];
  t = await tryIt(people, [does("remove")], { trials: [trials(mixed)], verdicts: [says("works", "Ben")] });
  const seen = t.asked[1][1][1].content;
  assert.match(seen, /Step 1: press "Remove" in "Ben"\n[^]*?gone: - text "Ben"/);
  assert.match(seen, /\* +- checkbox "Owner Ana" \[not checked\] \(before: \[checked\]\)/);
  assert.match(seen, /press "Owner" \(nothing named "Owner" is on screen\)/);
  assert.match(seen, /press "Nobody" \(nothing named/);
  // A sorted column's button gets an arrow in its name. The cell around it isn't the button.
  const sorted = `import {useState} from "react";\nexport default function Used(){const [up,set]=useState<boolean|null>(null);return <table><thead><tr><th><button type="button" onClick={()=>set(!up)}>{"Quantity"+(up===null?"":up?" ▲":" ▼")}</button></th></tr></thead><tbody>{(up?["1","2"]:["2","1"]).map(n=><tr key={n}><td><button type="button">{"Edit quantity "+n}</button></td></tr>)}</tbody></table>}`;
  t = await tryIt(sorted, [does("sort")], { trials: [trials([at("press", "Quantity"), at("press", "Quantity")])], verdicts: [says("works", "Quantity ▼")] });
  assert.match(t.asked[1][1][1].content, /Quantity ▲[^]*Step 2: press "Quantity"\n[^]*\*[^\n]*Quantity ▼/);
  // A button in a named card: another card's button isn't pressed instead.
  const cards = `import {useState} from "react";\nexport default function Used(){const [now,set]=useState("Pro");return <section aria-label="Plans"><p>Now: {now}</p>{["Basic","Pro","Team"].map(n=><section key={n} aria-label={n+" plan"}><h3>{n}</h3>{n!=="Basic"&&<button type="button" onClick={()=>set(n)}>Upgrade</button>}</section>)}</section>}`;
  t = await tryIt(cards, [does("upgrade")], { trials: [trials([at("press", "Upgrade", "", "Basic plan"), at("press", "Upgrade", "", "Team")])], verdicts: [says("works", "Now: Team")] });
  assert.match(t.asked[1][1][1].content, /\(nothing named "Upgrade" in "Basic plan" is on screen\)\n {2}nothing changed\nStep 2: press "Upgrade" in "Team"\n[^]*Now: Team/);
  const one = cards.replace('n!=="Basic"', 'n==="Team"');
  t = await tryIt(one, [does("upgrade")], { trials: [trials([at("press", "Upgrade", "", "Basic plan")]), trials([at("press", "Upgrade", "", "Somewhere else")])], verdicts: [says("retry", ""), says("works", "Now: Team")] });
  assert.equal(t.check.findings[0].verdict, "works");
  assert.match(t.asked[1][1][1].content, /nothing named "Upgrade" in "Basic plan" is on screen/);
  // Hidden characters and the step that is drawn differently are told too.
  const wizard = `import {useState} from "react";\nexport default function Used(){const [i,set]=useState(0);return <div><div>{["One","Two","Three"].map((s,n)=><span key={s} style={{fontWeight:n===i?700:400}}>{s}</span>)}</div><label>Code<input type={i?"text":"password"}/></label><button type="button" onClick={()=>set(1)}>Go</button></div>}`;
  t = await tryIt(wizard, [does("step")], { trials: [trials([at("press", "Go")])], verdicts: [says("works", "\"Two\" [bold]")] });
  assert.match(t.asked[0][1][1].content, /- text "One" \[bold\] \| "Two" \| "Three"\n[^]*- textbox "Code" \[characters hidden\]: contains ""/);
  assert.match(t.asked[1][1][1].content, /\* - text "One" \| "Two" \[bold\] \| "Three"\n\* - textbox "Code": contains ""/);
  assert.equal(t.check.findings[0].verdict, "works");
  // Pieces of text stay apart, and colors, states and options are told where they belong.
  const looks = `import {useState} from "react";\nexport default function Used(){const [bad,set]=useState(false);return <div><p>Depends on Build <span style={{color:"oklch(0.6 0.2 25)"}}>pending</span></p><table><tbody><tr style={{background:bad?"#fde2e2":"transparent"}}><td>Alan</td><td></td></tr></tbody></table><label>Size<select><option>S</option><option>M</option></select></label><input type="checkbox" aria-label="All" ref={e=>{if(e)e.indeterminate=true}} readOnly/><p style={{display:"none"}}>secret</p><button type="button" onClick={()=>set(true)}>Check</button></div>}`;
  t = await tryIt(looks, [does("rows")], { trials: [trials([at("press", "Check"), at("reload", "")])], verdicts: [says("works", 'row [red background]: "Alan"')] });
  assert.match(t.asked[0][1][1].content, /- text "Depends on Build" \| "pending" \[red text\]\n- table:\n {2}- row: "Alan" \| \(empty\)\n- combobox "Size": shows "S", options: "S", "M"\n- checkbox "All" \[partly checked\]/);
  assert.ok(!t.asked[0][1][1].content.includes("secret"));
  assert.match(t.asked[1][1][1].content, /\* {3}- row \[red background\]: "Alan"[^]*Step 2: reload\n[^]*\* {3}- row: "Alan"/);
  assert.equal(t.check.findings[0].verdict, "works");
  // Keys need the focus. Steps that went nowhere aren't a fault, and aren't taken again on the next draft.
  const keyed = `import {useState} from "react";\nexport default function Used(){const [n,set]=useState(1);return <button type="button" onKeyDown={e=>{if(e.key==="ArrowRight")set(n+1)}}>{"Tab "+n}</button>}`;
  t = await tryIt(keyed, [does("arrows")], { trials: [trials([at("key", "ArrowRight")]), trials([at("key", "Tab"), at("key", "ArrowRight")])], verdicts: [says("broken", "Tab 1"), says("works", "Tab 2")] });
  assert.match(t.asked[1][1][1].content, /key "ArrowRight" \(nothing has the focus/);
  assert.deepEqual([t.kinds, t.check.findings[0].verdict], [["trials", "verdicts", "trials", "verdicts"], "works"]);
  // A quote that was copied wrongly gets one more try, and still has to be there.
  t = await tryIt(counting(1), [does("count")], { trials: [more], verdicts: [says("works", "Count is 2")], quote: [{ quote: "Count: 2" }] });
  assert.deepEqual([t.kinds, t.check.findings[0].verdict], [["trials", "verdicts", "quote"], "works"]);
  t = await tryIt(counting(1), [does("count")], { trials: [more, more], verdicts: [says("works", "Count is 2"), says("works", "Count is 2")], quote: [{ quote: "Count is 2" }, {}] });
  assert.equal(t.check.findings[0].verdict, "unsure");
  // The right quote doesn't make up for a step that changed nothing, or a wrong sum.
  t = await tryIt(inert, [does("count")], { trials: [more, more], verdicts: [says("works", "x"), says("works", "x")], quote: [{ quote: "Count: 1" }, { quote: "Count: 1" }] });
  assert.equal(t.check.findings[0].verdict, "unsure");
  // Nothing of a long screen is cut off: every seat and the last step are told.
  const seats = `import {useState} from "react";\nexport default function Used(){const [on,set]=useState(false);return <div>{Array.from({length:120},(_,i)=><button key={i} type="button" disabled={on&&i>0} onClick={()=>set(!on)}>{"Seat number "+i}</button>)}<p>{on?"Full":"Free"}</p></div>}`;
  t = await tryIt(seats, [does("seats")], { trials: [trials(Array.from({ length: 6 }, () => at("press", "Seat number 0")))], verdicts: [says("works", "Free")] });
  const long = t.asked[1][1][1].content;
  assert.match(long, /Step 6:[^]*\* - button "Seat number 119" \(before: \[disabled\]\)\n\* - text "Free"/);
  assert.ok(!/gone:[^\n]*Seat/.test(long));
  // Where only the focus moved, what the tester is told is a line that can be quoted.
  t = await tryIt(keyed, [does("focus")], { trials: [trials([at("key", "Tab")])], verdicts: [says("works", "focus is on: Tab 1")] });
  assert.match(t.asked[1][1][1].content, /nothing changed but the focus:\n\* - focus is on: Tab 1/);
  assert.notEqual(t.check.findings[0].why, "What was quoted isn't on screen.");
  // Focus, a state in between, and a crash.
  t = await tryIt(sheet("padding: 8"), [does("focus")], { trials: [trials([at("press", "Delete account"), at("key", "Escape")])], verdicts: [says("works", "dialog")] });
  assert.match(t.asked[1][1][1].content, /key "Escape"[^]*focus is on: Delete account/);
  const saving = `import {useState} from "react";\nexport default function Used(){const [s,set]=useState("Save");return <button type="button" onClick={()=>{set("Saving…");setTimeout(()=>set("Saved"),700)}}>{s}</button>}`;
  t = await tryIt(saving, [does("save")], { trials: [trials([at("press", "Save")])], verdicts: [says("works", "Saved")] });
  assert.match(t.asked[1][1][1].content, /Saving…[^]*wait a moment[^]*"Saved"/);
  const crash = `import {useState} from "react";\nexport default function Used(){const [w,setW]=useState("");const [s,set]=useState<string[]|null>([]);return <div><p>{s!.length}</p><label>Word <input value={w} onChange={e=>setW(e.target.value)}/></label><button type="button" onClick={()=>{if(w==="boom")set(null)}}>Go</button></div>}`;
  t = await tryIt(crash, [does("go")], { trials: [trials([at("fill", "Word", "boom"), at("press", "Go")])] });
  assert.deepEqual([t.kinds, t.check.findings[0].verdict], [["trials"], "broken"]);
  console.log("Trying, judging, refuting and remembering passed.");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
