import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createApplyService, createComposeService } from "@point-edit/server";
import { verifyVisual } from "../packages/server/dist/compose/visual.js";

const root = fs.mkdtempSync(path.resolve(".pe-check-"));
const original = globalThis.fetch;
try {
  fs.mkdirSync(path.join(root, "src/components"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^18", "react-dom": "^18" } }));
  fs.writeFileSync(path.join(root, "src/index.css"), ".wide { width: 550px }");
  const compose = createComposeService(root, { apiKey: "fixture" }, createApplyService(root));
  const answer = body => ({ name: "Greeting", summary: "Greeting", code: `export default function Greeting() { return ${body} }\n` });
  const bad = answer('<div className="wide">Welcome</div>');
  const good = answer('<div>Welcome</div>');
  const queue = [bad, good, bad, bad, bad, bad];
  const requests = [];
  globalThis.fetch = async (_, init) => {
    requests.push(JSON.parse(init.body));
    if (requests.length === 2) assert.equal(compose.drafts().length, 0);
    return Response.json({ choices: [{ message: { content: JSON.stringify(queue.shift()) } }] });
  };
  const first = await compose.handle({ action: "draft", description: "Greeting", name: "Greeting" });
  assert.ok(first.ok, first.error);
  assert.equal(first.draft.attempts, 2);
  assert.match(requests[1].messages.at(-1).content, /390px: Horizontal overflow/);
  assert.doesNotMatch(requests[1].messages.at(-1).content, /720px: Horizontal overflow/);
  assert.equal(first.draft.checks.find(c => c.id === "layout").status, "pass");
  const file = path.join(root, first.draft.previewUrl);
  const saved = fs.readFileSync(file, "utf8");
  assert.equal(saved, good.code);
  const revision = await compose.handle({ action: "revise", draftId: first.draft.id, request: "Make it wider" });
  assert.equal(revision.ok, false);
  assert.equal(revision.attempts, 5);
  assert.equal(queue.length, 0);
  assert.equal(fs.readFileSync(file, "utf8"), saved);
  assert.equal(compose.drafts()[0].code, saved);
  for (const [body, pattern] of [
    ['<p style={{overflow:"hidden",height:2}}>Text</p>', /Clipped text/],
    ["null", /No visible/],
    ['<button type="button" aria-expanded={false}>Show</button>', /Enter did not activate/],
    ['<input type="checkbox" checked={false} onChange={() => {}} />', /does not toggle/],
    ['<input value="" onChange={() => {}} />', /discards input/],
    ['<button type="button" onClick={() => {throw Error("private")}}>Try</button>', /runtime error/],
    ['<div style={{height:50}} />', /No visible pixels/],
    ['<button type="button"><span role="none"><a href="#x">Delete</a></span></button>', /another control inside it/],
    ['<div>{(() => { throw new Error("private") })()}</div>', /runtime error/],
  ]) {
    const check = await verifyVisual(root, path.join(root, "src/Greeting.tsx"), answer(body).code, new Map(), "");
    assert.equal(check.status, "fail");
    assert.match(check.problems.join(" "), pattern);
    assert.doesNotMatch(check.problems.join(" "), /private/);
  }
  // A font or a picture from elsewhere is left out here. That says nothing about the component, however often it's tried.
  fs.writeFileSync(path.join(root, "src/index.css"), Array.from({ length: 12 }, (_, i) => `@font-face { font-family: Own; src: url(./own-${i}.woff2); unicode-range: U+${i}0-${i}F }`).join("\n") + "\nbody { font-family: Own }");
  for (const body of ["<p>0123 Hello</p>", '<div><img alt="Us" src="https://example.test/us.png" width={40} height={40} /><p>Hello</p></div>'])
    for (const check of await Promise.all([1, 2, 3].map(() => verifyVisual(root, path.join(root, "src/Greeting.tsx"), answer(body).code, new Map(), ""))))
      assert.deepEqual(check.problems, []);
  // A field for a code takes digits only.
  assert.deepEqual((await verifyVisual(root, path.join(root, "src/Code.tsx"), `import { useState } from "react";\nexport default function Code() { const [v, set] = useState(""); return <input aria-label="Code" value={v} onChange={(e) => set(e.target.value.replace(/\\D/g, ""))} />; }`, new Map(), "")).problems, []);
  // Open from the start is fine when it can be closed.
  const panel = (close) => `import { useEffect, useRef, useState } from "react";\nexport default function Panel({ onClose = () => {} }: { onClose?: () => void }) { const ref = useRef<HTMLDialogElement>(null); const [open, setOpen] = useState(true); useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close(); }, [open]); return <><p>Shop</p><dialog ref={ref}><p>Cart</p><button type="button" onClick={() => ${close}}>Close</button></dialog></>; }`;
  assert.match((await verifyVisual(root, path.join(root, "src/Panel.tsx"), panel("onClose()"), new Map(), "")).problems.join(" "), /open from the start and its "Close" button doesn't close it/);
  assert.deepEqual((await verifyVisual(root, path.join(root, "src/Panel.tsx"), panel("setOpen(false)"), new Map(), "")).problems, []);
  // A menu opens at its button, also where a grid stretches the component.
  const menu = (box, list = "") => `import { useState } from "react";
export default function Menu() {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: "relative", ${box} }}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>Pick</button>
      {open && <div role="menu" style={{ position: "absolute", top: "100%", left: 0, ${list} }}><button type="button" role="menuitem">One</button></div>}
    </div>
  );
}
`;
  await Promise.all([
    [menu('display: "inline-block"'), /in a grid or a row that stretches/],
    [menu('width: "fit-content", alignSelf: "start"', "marginTop: 120"), /opens 120px away/],
    [menu('width: "fit-content", alignSelf: "start"'), null],
  ].map(async ([code, pattern]) => {
    const check = await verifyVisual(root, path.join(root, "src/Menu.tsx"), code, new Map(), "");
    if (pattern) assert.match(check.problems.join(" "), pattern);
    else assert.deepEqual(check.problems, []);
  }));
  for (const [body, expected] of [
    ['<div><button type="button" aria-labelledby="missing">Go</button></div>', "no rendered target"],
    ['<div role="tablist"><button type="button" role="tab" aria-selected={true} aria-controls="missing">A</button></div>', "no rendered target"],
    // A width in a row that turns into a height in a column.
    ['<div style={{display:"flex",flexDirection:"column",height:300}}><div style={{flex:"0 0 60px",overflow:"hidden"}}><p>Team</p><button type="button">Choose</button></div></div>', "Cut off: the bottom of a <button>"],
    // The next slide is outside on purpose.
    ['<div style={{height:40,overflow:"hidden"}}><div style={{height:40}}>One</div><div style={{height:40}}><button type="button">Two</button></div></div>', ""],
    ['<div style={{display:"flex",gap:8}}>{["A","B","C"].map(n => <div key={n} style={{flex:1,minWidth:0}}><button type="button" style={{width:"100%",overflow:"hidden",whiteSpace:"nowrap",padding:0}}>Choose the {n} plan for everyone</button></div>)}</div>', "one of 3 items that share a row"],
    ['<div><span id="label">A</span><span id="label">B</span><button type="button" aria-labelledby="label">Go</button></div>', "duplicate ID"],
  ]) {
    const check = await verifyVisual(root,path.join(root,"src/Greeting.tsx"),answer(body).code,new Map(),"");
    if (expected) assert.ok(check.problems.join(" ").includes(expected), check.problems.join(" "));
    else assert.equal(check.status,"pass",check.problems.join(" "));
  }
  // A tab says which panel it opens before that panel is drawn.
  const tabs = await verifyVisual(root, path.join(root, "src/Tabs.tsx"), `
    import {useState} from "react";
    export default function Tabs() {
      const [on, setOn] = useState("a");
      return <div><div role="tablist">{["a","b"].map(t => <button key={t} type="button" role="tab" aria-selected={on === t} aria-controls={"panel-" + t} onClick={() => setOn(t)}>Tab {t}</button>)}</div><div role="tabpanel" id={"panel-" + on}>Panel {on}</div></div>;
    }`, new Map(), "");
  assert.equal(tabs.status, "pass", tabs.problems.join(" "));
  const preview = await verifyVisual(root, path.join(root, "src/Preview.tsx"), `
    import {useState} from "react";
    export default function Preview() {
      const [open, setOpen] = useState(false);
      return <div><div style={{height: open ? "auto" : 40, overflow:"hidden"}}><p>First</p><p>Second</p></div><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Show more</button></div>;
    }`, new Map(), "");
  assert.equal(preview.status, "pass", preview.problems.join(" "));
  const interactive = await verifyVisual(root, path.join(root, "src/Interactive.tsx"), `
    import {useState} from "react";
    export default function Interactive() {
      const [open, setOpen] = useState(false);
      return <div><input type="email" /><select><option>A</option><option>B</option></select>
        <input type="checkbox" /><button type="button" aria-controls="panel" aria-expanded={open} onClick={()=>setOpen(!open)}>Show</button>{open && <p id="panel">Details</p>}</div>;
    }`, new Map(), "");
  assert.equal(interactive.status, "pass", interactive.problems.join(" "));
  assert.match(interactive.note, /input, select, checkbox, button/);
  // Uses the component the way the request says it works.
  const use = async (topic, body, state = "") => {
    const code = `import { useState } from "react";\nexport default function Used() {\n${state}\nreturn ${body};\n}`;
    const check = await verifyVisual(root, path.join(root, "src/Used.tsx"), code, new Map(), "", topic);
    return check.status === "pass" ? "" : check.problems.join(" ");
  };
  const cart = "shopping bag with quantity limits, removal and subtotal";
  const stepper = '<button type="button" aria-label="Increase quantity" onClick={() => setQty(Math.min(5, qty + 1))}>+</button>';
  const qty = "const [qty, setQty] = useState(1);";
  assert.equal(await use(cart, `<div>{qty} ${stepper}<p>Subtotal $\{(qty * 20).toFixed(2)}</p></div>`.replace("$\\", "$"), qty), "");
  assert.match(await use(cart, `<div>{qty} ${stepper}<p>Subtotal $20</p></div>`, qty), /doesn't change any amount/);
  assert.match(await use(cart, "<p>Your bag is empty. Quantity 0</p>"), /no quantity control can be reached/);
  assert.match(await use(cart, "<p>Subtotal $20</p>"), /needs a quantity/);
  assert.equal(await use(cart, `<div><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Bag</button>{open && <div>{qty} ${stepper}<p>{"$" + qty * 20}</p></div>}</div>`, qty + "const [open, setOpen] = useState(false);"), "");
  const invite = "Email form with inline confirmation";
  const form = after => `<form onSubmit={e => { e.preventDefault(); setDone(true); }}><label>Email <input type="email" required /></label><button type="submit">Invite</button>${after}</form>`;
  const done = "const [done, setDone] = useState(false);";
  assert.equal(await use(invite, form('{done && <p role="status">Sent</p>}'), done), "");
  assert.match(await use(invite, form(""), done), /changes nothing on screen/);
  const add = done => `<div><label>Size <select><option>S</option></select></label><button type="button" onClick={() => ${done}}>Add to cart</button>{done && <p>Added</p>}</div>`;
  assert.equal(await use("configurator with add confirmation", add("setDone(true)"), done), "");
  assert.match(await use("configurator with add confirmation", add('console.log("added")'), done), /changes nothing on screen/);
  assert.match(await use("configurator with add confirmation", '<button type="button" onClick={() => { setDone(true); setTimeout(() => setDone(false), 500); }}>{done ? "Processing..." : "Add to cart"}</button>', done), /only a busy label/);
  assert.equal(await use("configurator with add confirmation", '<button type="button" onClick={() => setDone(true)}>{done ? "Added" : "Add to cart"}</button>', done), "");
  const refund = total => `<label>Quantity <input type="number" min="1" value={qty} onChange={e => setQty(e.target.value)} />{"Refund $" + ${total}}</label>`;
  assert.match(await use("returns with quantity validation and refund", refund("(Number(qty) > 0 ? 40 : 0)"), 'const [qty, setQty] = useState("");'), /doesn't change any amount/);
  assert.equal(await use("returns with quantity validation and refund", refund("Number(qty) * 40"), 'const [qty, setQty] = useState("");'), "");
  // The same for a quantity kept as typed in a text field: a total that follows passes, one that doesn't is still caught.
  const asTyped = (total, field = 'aria-label="Quantity, line 1"') => `<div><input type="text" ${field} value={qty} onChange={e => setQty(e.target.value)} /><p>Total ${"$"}{${total}}</p></div>`;
  const two = 'const [qty, setQty] = useState("2");';
  for (const field of ['aria-label="Quantity, line 1"', 'inputMode="numeric" aria-label="Mugs"']) {
    assert.equal(await use("invoice with editable quantity and total", asTyped("(Number(qty) || 0) * 40", field), two), "");
    assert.match(await use("invoice with editable quantity and total", asTyped("80", field), two), /doesn't change any amount/);
  }
  assert.match(await use("invoice with editable quantity and total", asTyped("(Number(qty) || 0) * 40", 'aria-label="Description"'), 'const [qty, setQty] = useState("");'), /no quantity control can be reached/);
  // An empty number field gets a number, so the form is sent and its confirmation is looked for.
  const booking = (after) => `<form onSubmit={e => { e.preventDefault(); if (Number(guests) > 0) ${after}; }}><label>Guests <input type="text" inputMode="numeric" value={guests} onChange={e => setGuests(e.target.value)} /></label><button type="submit" disabled={!(Number(guests) > 0)}>Book</button>{ok && <p>Booked</p>}</form>`;
  const guests = 'const [guests, setGuests] = useState(""); const [ok, setOk] = useState(false);';
  assert.equal(await use("booking with confirmation", booking("setOk(true)"), guests), "");
  assert.match(await use("booking with confirmation", booking("setOk(false)"), guests), /changes nothing on screen/);
  const bag = undo => `<div>{items.map(i => <p key={i}>{i} $5 <button type="button" aria-label={"Remove " + i} onClick={() => { setPast(items); setItems(items.filter(x => x !== i)); }}>x</button></p>)}{past && <button type="button" onClick={() => setItems(${undo})}>Undo</button>}</div>`;
  const items = 'const [items, setItems] = useState(["Mug", "Pen"]);\nconst [past, setPast] = useState<string[] | null>(null);';
  assert.equal(await use("list with removal and undo", bag("past"), items), "");
  assert.match(await use("list with removal and undo", bag("items"), items), /Undo doesn't bring back/);
  assert.match(await use("list with removal and undo", bag("past").replace(">Undo<", ">Back<"), items), /offers to undo/);
  // It begins the way the request says, before anyone used it.
  const wallet = 'A wallet with "$50 left".';
  assert.equal(await use(wallet, "<p>$<b>50</b> left</p>"), "");
  assert.match(await use(wallet, "<p>$38 left</p>"), /begins with "\$50 left"/);
  assert.equal(await use(wallet, '<div><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Wallet</button>{open && <p>$50 left</p>}</div>', "const [open, setOpen] = useState(false);"), "");
  // A checkbox the keyboard can use and the pointer can't: its label belongs to another id.
  const agree = (id) => `<div><label htmlFor="a"><input id="${id}" type="checkbox" checked={on} onChange={() => setOn(!on)} style={{position:"absolute",width:1,height:1,opacity:0}} /><span>Agree to it</span></label></div>`;
  const ticked = "const [on, setOn] = useState(false);";
  assert.equal(await use("agreement", agree("a"), ticked), "");
  assert.match(await use("agreement", agree("b"), ticked), /clicking a checkbox or switch does nothing/);
  // Deleting, with a choice before it and a question after it.
  const files = (after) => `<div>{list.map(n => <label key={n} style={{display:"block"}}><input type="checkbox" checked={picked === n} onChange={() => setPicked(n)} />{n}</label>)}<button type="button" disabled={!picked} onClick={() => setAsk(true)}>Delete</button>{ask && <div role="dialog" aria-label="Sure?"><button type="button" onClick={() => { ${after} setPicked(""); setAsk(false); }}>Delete</button></div>}</div>`;
  const chosen = 'const [list, setList] = useState(["a.txt", "b.txt"]); const [picked, setPicked] = useState(""); const [ask, setAsk] = useState(false);';
  assert.equal(await use("files people can delete", files("setList(list.filter(n => n !== picked));"), chosen), "");
  assert.match(await use("files people can delete", files(""), chosen), /deleting removes nothing/);
  assert.match(await use("a card", '<button type="button">Pay</button>'), /has no onClick/);
  // The Planner's checklist, on the same bag.
  const step = (to, target = "", value = "") => ({ do: to, target, value });
  const planned = async (body, state, ...steps) => {
    const code = `import { useState } from "react";\nexport default function Used() {\n${state}\nreturn ${body};\n}`;
    return (await verifyVisual(root, path.join(root, "src/Used.tsx"), code, new Map(), "", "bag", [{ requirement: "bag", steps }])).planned[0];
  };
  const filter = async (works) => {
    const code = `import {useState} from "react";
      export default function Used(){ const [v,set]=useState("All");return <div>
        <select aria-label="Actor" value={v} onChange={e=>set(e.target.value)}><option>All</option><option>Ben</option></select>
        {${works?'v==="All"':'true'} && <p>Deploy</p>}<p>Rollback</p></div>}`;
    return (await verifyVisual(root,path.join(root,"src/Used.tsx"),code,new Map(),"","actor filter",[
      {requirement:"actor filter",steps:[step("choose","Actor","Ben"),step("expect_no_text","Deploy"),step("expect_text","Rollback")]},
      {requirement:"actor filter",steps:[step("choose","Actor","Ben"),step("expect_text","Ben")]},
    ])).planned;
  };
  const filtered = await filter(true);
  assert.equal(filtered[0], null);
  assert.match(filtered[1], /isn't on screen/);
  assert.match((await filter(false))[0], /still on screen/);
  assert.match(await planned("<div><button>Change</button><button>Undo</button></div>", "",step("remember"),step("press","Change"),step("press","Undo"),step("expect_same_as_remembered")),/nothing changed/);
  const persistence = async (keep) => {
    const code = `import {useState} from "react";
      export default function Used(){ const [v,set]=useState("");const [next,go]=useState(false);
      return next?<button onClick={()=>go(false)}>Back</button>:<div>
        <input aria-label="Name" value={v} onChange={e=>set(e.target.value)}/>
        <button onClick={()=>{go(true);${keep?"":"set('')"}}}>Next</button></div>}`;
    return (await verifyVisual(root,path.join(root,"src/Used.tsx"),code,new Map(),"","preserve input",[
      {requirement:"back navigation",steps:[step("fill","Name","Ana"),step("press","Next"),step("press","Back"),step("expect_text","Ana")]},
    ])).planned[0];
  };
  assert.equal(await persistence(true),null);
  assert.match(await persistence(false),/isn't on screen/);
  const nameCheck=step("expect_name","April week 3 unavailable","cell");
  const namedCell='<table><tbody><tr><td aria-label="April week 3 unavailable">—</td></tr></tbody></table>';
  assert.equal(await planned(namedCell,"",step("expect_text","—"),nameCheck),null);
  assert.match(await planned(namedCell,"",step("expect_text","April week 3 unavailable")),/isn't on screen/);
  assert.match(await planned(namedCell.replace("April","May"),"",nameCheck),/accessible name/);
  const replacement=[step("choose","Display","Counts"),step("expect_replace","72%","36 users")];
  const switcher=(value)=>`<div><select aria-label="Display" onChange={()=>setMode(true)}><option>Percent</option><option>Counts</option></select><p>{${value}}</p></div>`;
  const mode='const [mode,setMode]=useState(false);';
  assert.equal(await planned(switcher('mode?"36 users":"72%"'),mode,...replacement),null);
  assert.match(await planned(switcher('"72%"'),mode,...replacement),/still visible/);
  assert.match(await planned(switcher('"36 users"'),mode,...replacement),/did not demonstrate/);
  const sort = [step("press","Sort"),step("expect_before","A","B")];
  const table = '<div><button onClick={()=>setSorted(true)}>Sort</button><ul>{(sorted?["A","B"]:["B","A"]).map(x=><li key={x}>{x}</li>)}</ul></div>';
  assert.equal(await planned(table,"const [sorted,setSorted]=useState(false);",...sort),null);
  assert.match(await planned(table,"const [sorted,setSorted]=useState(true);",...sort),/did not demonstrate/);
  const mark = [step("fill","Search","Cat"),step("expect_highlight","Cat")];
  const search = '<div><input aria-label="Search" onChange={()=>setFound(true)}/>{found?<mark>Cat</mark>:"Cat"}</div>';
  assert.equal(await planned(search,"const [found,setFound]=useState(false);",...mark),null);
  assert.match(await planned(search,"const [found,setFound]=useState(true);",...mark),/did not demonstrate/);
  const esc = [step("press","Open"),step("key","Escape"),step("expect_no_text","Dialog")];
  const dialog = (works) => `<div onKeyDown={e=>{if(e.key==="Escape") ${works?"setOpen(false)":"return"}}}><button onClick={()=>setOpen(true)}>Open</button>{open&&<p>Dialog</p>}</div>`;
  const openState = "const [open,setOpen]=useState(false);";
  assert.equal(await planned(dialog(true),openState,...esc),null);
  assert.match(await planned(dialog(false),openState,...esc),/still on screen/);
  assert.equal(await planned('<label><input type="checkbox"/>Admin</label>',"",step("tick","Admin"),step("expect_checked","Admin")),null);
  assert.match(await planned('<label><input type="checkbox"/>Admin</label>',"",step("tick","Admin"),step("expect_unchecked","Admin")),/wrong checked/);
  // A second tick turns it off again, and a parent can be half ticked.
  const box = works => `<label><input type="checkbox" checked={on} onChange={() => ${works ? "setOn(!on)" : "setOn(true)"}} />Annual</label>`;
  const price = works => `<div>${box(works)}<p>{on ? "$8" : "$10"}</p></div>`;
  const on = "const [on, setOn] = useState(false);";
  const twice = [step("remember"), step("tick", "Annual"), step("expect_text", "$8"), step("tick", "Annual"), step("expect_same_as_remembered")];
  assert.equal(await planned(price(true), on, ...twice), null);
  assert.match(await planned(price(false), on, ...twice), /isn't back to what it showed/);
  assert.equal(await planned(price(true), on, step("tick", "Annual"), step("untick", "Annual"), step("expect_unchecked", "Annual")), null);
  const parent = mixed => `<div role="checkbox" tabIndex={0} aria-label="Home" aria-checked="${mixed}">Home</div>`;
  assert.equal(await planned(parent("mixed"), "", step("expect_mixed", "Home")), null);
  assert.match(await planned(parent("true"), "", step("expect_mixed", "Home")), /wrong checked/);
  // Only the row that was meant counts, whatever the others show and whichever tags draw them.
  const inside = (within, ...s) => ({ ...step(...s), within });
  const jobs = (tag, changes) => `<${tag === "li" ? "ul" : "div"}>{["Lint", "Unit tests", "Deploy"].map(name => <${tag} key={name}><span>{name}</span> <b>{name === "Lint" || (done && name === "${changes}") ? "Passed" : "Failed"}</b> <button type="button" onClick={() => setDone(true)}>Retry</button></${tag}>)}</${tag === "li" ? "ul" : "div"}>`;
  const run = "const [done, setDone] = useState(false);";
  const retry = [inside("Unit tests", "press", "Retry"), inside("Unit tests", "expect_replace", "Failed", "Passed")];
  for (const tag of ["li", "div"]) {
    assert.equal(await planned(jobs(tag, "Unit tests"), run, ...retry), null);
    assert.match(await planned(jobs(tag, "Deploy"), run, ...retry), /previous output is still visible/);
    assert.match(await planned(jobs(tag, ""), run, inside("Unit tests", "press", "Retry"), inside("Unit tests", "expect_text", "Passed")), /isn't on screen/);
    assert.match(await planned(jobs(tag, "Unit tests"), run, inside("Lint", "press", "Retry"), inside("Lint", "expect_text", "Passed")), /on screen all the time/);
  }
  assert.match(await planned(jobs("li", "Unit tests"), run, inside("Build", "press", "Retry"), step("expect_text", "Passed")), /no row or section named "Build" could be found/);
  assert.match(await planned(jobs("li", "Unit tests").replaceAll('"Deploy"', '"Unit tests"').replace("key={name}", "key={Math.random()}"), run, ...retry), /names more than one row/);
  const board = "<div>{[\"To do\", \"Done\"].map(c => <section key={c}><h3>{c}</h3>{(c === \"Done\") === done && <p>Fix login</p>}<button type=\"button\" onClick={() => setDone(!done)}>Move</button></section>)}</div>";
  const moved = [inside("To do", "press", "Move"), inside("To do", "expect_no_text", "Fix login"), inside("Done", "expect_text", "Fix login")];
  assert.equal(await planned(board, run, ...moved), null);
  assert.match(await planned(board.replace("setDone(!done)", "void 0"), run, ...moved), /still on screen/);
  // Unlocking has to come from the steps.
  const unlock = first => `<div><button type="button" onClick={() => setDone(true)}>Build</button><button type="button" disabled={${first} && !done}>Deploy</button></div>`;
  const opens = [step("press", "Build"), step("expect_enabled", "Deploy")];
  assert.equal(await planned(unlock("true"), run, ...opens), null);
  assert.match(await planned(unlock("false"), run, ...opens), /can be used all the time/);
  // "No warning yet" is fair if the same check brings the warning up, and never on its own.
  const limit = works => `<div><button type="button" onClick={() => setCount(count + 1)}>Add</button><p>{count} days</p>{${works} && <p>Too many</p>}</div>`;
  const counter = "const [count, setCount] = useState(0);";
  const warns = [step("press", "Add"), step("expect_no_text", "Too many"), step("press", "Add"), step("expect_text", "Too many")];
  assert.equal(await planned(limit("count > 1"), counter, ...warns), null);
  assert.match(await planned(limit("count > 0"), counter, ...warns), /still on screen/);
  assert.match(await planned(limit("count > 5"), counter, ...warns), /isn't on screen/);
  assert.match(await planned(limit("count > 5"), counter, ...warns.slice(0, 2)), /never visible/);
  // What was just pressed is no result, though another button's new label is.
  const times = `<div><label>Zone <select onChange={() => setDone(true)}><option>London</option><option>Tokyo</option></select></label><button type="button">{done ? "18:00" : "9:00"}</button></div>`;
  assert.equal(await planned(times, run, step("choose", "Zone", "Tokyo"), step("expect_replace", "9:00", "18:00")), null);
  assert.match(await planned(`<button type="button" onClick={() => setDone(true)}>{done ? "Counts" : "Percent"}</button>`, run, step("press", "Percent"), step("expect_replace", "Percent", "Counts")), /exactly one of the old and new/);
  // "Open" isn't in "Reopen", nor "5" in "50".
  const thread = `<div><p>{done ? "Resolved" : "Open"}</p><button type="button" onClick={() => setDone(!done)}>{done ? "Reopen" : "Resolve"}</button></div>`;
  const reopen = [step("press", "Resolve"), step("expect_text", "Resolved"), step("press", "Reopen"), step("expect_text", "Open")];
  assert.equal(await planned(thread, run, ...reopen), null);
  assert.match(await planned(thread.replace('"Resolved" : "Open"', '"Resolved" : "Closed"'), run, ...reopen), /"Open" isn't on screen/);
  assert.match(await planned(`<div><button type="button" onClick={() => setDone(true)}>Add</button>{done && <p>Total: 50</p>}</div>`, run, step("press", "Add"), step("expect_text", "Total: 5")), /isn't on screen/);
  assert.equal(await planned(`<div><button type="button" onClick={() => setDone(true)}>Edit</button><p><span>Profile</span>{done && <span>Modified</span>}</p></div>`, run, step("press", "Edit"), step("expect_text", "Modified")), null);
  // A column of a table can be named as well, and only its own cells count.
  const matrix = column => `<table><thead><tr><th>Action</th>{["Admin", "Editor"].map(r => <th key={r} scope="col">{r} <button type="button" onClick={() => setOn(["Read", "Write"].map(a => a + (r === "Editor" ? "${column}" : r)))}>Select all</button></th>)}</tr></thead><tbody>{["Read", "Write"].map(a => <tr key={a}><th scope="row">{a}</th>{["Admin", "Editor"].map(r => <td key={r}><input type="checkbox" aria-label={a} checked={on.includes(a + r)} onChange={() => setOn(on.includes(a + r) ? on.filter(x => x !== a + r) : [...on, a + r])} /></td>)}</tr>)}</tbody></table>`;
  const all = [inside("Editor", "press", "Select all"), inside("Editor", "expect_checked", "Write"), inside("Admin", "expect_unchecked", "Write")];
  const grants = "const [on, setOn] = useState<string[]>([]);";
  assert.equal(await planned(matrix("Editor"), grants, ...all), null);
  assert.match(await planned(matrix("Admin"), grants, ...all), /wrong checked state/);
  // A closed dialog that a style keeps on screen.
  const sheet = style => `import {useRef} from "react";\nexport default function Used(){const d=useRef<HTMLDialogElement>(null);return <div><button type="button" onClick={()=>d.current?.showModal()}>Delete account</button><dialog ref={d} aria-label="Sure?" style={{${style}}}><button type="button" onClick={()=>d.current?.close()}>Cancel</button></dialog></div>}`;
  const visual = (code, tester) => verifyVisual(root, path.join(root, "src/Used.tsx"), code, new Map(), "", "account", [], tester);
  assert.match((await visual(sheet('display: "flex"'))).problems.join(), /closed <dialog> is on screen/);
  assert.equal((await visual(sheet("padding: 8"))).status, "pass");
  const back = [step("remember"), step("press", "Remove Mug"), step("expect_no_text", "Mug $5"), step("press", "Undo"), step("expect_same_as_remembered")];
  assert.equal(await planned(bag("past"), items, ...back), null);
  assert.match(await planned(bag("items"), items, ...back), /isn't back to what it showed before, after: remember/);
  const amount = [step("fill", "Quantity", "2"), step("expect_amount_change")];
  const quantity = total => `<label>Quantity <input type="number" value={qty} onChange={e => setQty(Number(e.target.value))} />{"$" + ${total}}</label>`;
  assert.equal(await planned(quantity("qty * 5"), qty, ...amount), null);
  assert.match(await planned(quantity("5"), qty, ...amount), /no money amount changed/);
  assert.match(await planned("<button>Filter</button>", "", step("press", "Filter"), step("expect_no_text", "Missing row")), /never visible/);
  assert.match(await planned('<input aria-label="Search" />', "", step("fill", "Search", "Needle"), step("expect_text", "Needle")), /isn.t on screen/);
  assert.match(await planned("<p>x</p>", "", step("press", "Pay"), step("expect_text", "Paid")), /no button named "Pay" could be found, on the first screen/);
  const unchanged = "<div><p>12 units</p><button>Refresh</button></div>";
  const initial = step("expect_static_text", "12 units");
  assert.equal(await planned(unchanged, "", initial), null);
  assert.match(await planned("<p>12</p>", "", initial), /isn't on screen/);
  assert.match(await planned(unchanged, "", step("press","Refresh"), initial), /before interaction/);
  assert.match(await planned(unchanged, "", initial, step("press","Refresh"), step("expect_text","12 units")), /on screen all the time/);
  // A heading with the expected words is not the message.
  const wizard = (heading, error) => `<div><h3>${heading}</h3><button type="button" onClick={() => setTried(true)}>Next</button>{tried && <p>${error}</p>}</div>`;
  const empty = [step("press", "Next"), step("expect_text", "Enter your address")];
  assert.equal(await planned(wizard("Address", "Enter your address"), "const [tried, setTried] = useState(false);", ...empty), null);
  assert.match(await planned(wizard("Enter your address", "x"), "const [tried, setTried] = useState(false);", ...empty), /on screen all the time/);
  // "Type 2, then choose a reason": the total follows the first, and needn't change again.
  const reasoned = total => `<div>${quantity(total)}<label>Reason <select><option value="">-</option><option>Damaged</option></select></label></div>`;
  const both = [step("fill", "Quantity", "2"), step("choose", "Reason", "Damaged"), step("expect_amount_change")];
  assert.equal(await planned(reasoned("qty * 5"), qty, ...both), null);
  assert.match(await planned(reasoned("5"), qty, ...both), /no money amount changed/);
  // After an error the form is still there, and a corrected entry goes on.
  const recover = async (body, ...steps) => {
    const code = `import { useState } from "react";\nexport default function Used() {\nconst [address, setAddress] = useState(""); const [error, setError] = useState(""); const [step, setStep] = useState(0);\nconst next = () => { if (!address.trim()) { setError("Enter your address"); return; } setStep(1); };\nreturn ${body};\n}`;
    const check = await verifyVisual(root, path.join(root, "src/Used.tsx"), code, new Map(), "", "bag", [{ requirement: "bag", steps }]);
    assert.equal(check.planned[0], null);
    return check.problems.join(" ");
  };
  const typed = clear => `<label>Address <input type="text" value={address} onChange={e => { setAddress(e.target.value); ${clear} }} /></label>`;
  const go = '<button type="button" onClick={next}>Next</button>';
  const message = "{error && <p>{error}</p>}";
  assert.equal(await recover(`<div>{step ? <p>Shipping</p> : <>${typed('setError("");')}${message}${go}</>}</div>`, ...empty), "");
  assert.match(await recover(`<div>{error ? <><p>{error}</p><button type="button" onClick={() => setStep(0)}>Start again</button></> : <>${typed("")}${go}</>}</div>`, ...empty), /Behavior: once "Enter your address" is shown, the fields are gone.*after: press "Next"/);
  assert.match(await recover(`<div>${typed("")}${message}${go}</div>`, ...empty), /stays on screen after the entry is corrected/);
  assert.match(await recover(`<div>{error ? <><label>Shipping <input /></label>${message}</> : <>${typed("")}${go}</>}</div>`, ...empty), /its field disappeared/);
  assert.match(await recover(`<div>${typed('setError("");')}${message}${message}${go}</div>`, ...empty), /shown more than once/);
  const checkout = async action => {
    const source = `import { useState } from "react";
      export default function Used() {
        const [step,setStep] = useState(0);
        return <div>{step < 2 ? <button onClick={()=>setStep(step+1)}>Continue</button> :
          step === 2 ? <button onClick={()=>${action}}>Confirm Order</button> : <p>Order confirmed</p>}</div>;
      }`;
    return (await verifyVisual(root, path.join(root, "src/Used.tsx"), source, new Map(), "", "checkout with final confirmation")).problems;
  };
  assert.match((await checkout('console.log("Done")')).join(" "), /changes nothing/);
  assert.deepEqual(await checkout('setStep(3)'), []);
  // Back at the corrected entry, the old message is gone.
  const steps = (clear, name = "Back", undo = "") => `<div>{step ? <><p>Shipping</p><button type="button" onClick={() => { setStep(0); ${undo} }}>${name}</button></> : <>${typed(clear)}${message}${go}</>}</div>`;
  assert.match(await recover(steps(""), ...empty), /"Enter your address" is on screen again after the entry is corrected/);
  assert.match(await recover(steps("", "\u2190 Previous step"), ...empty), /is on screen again/);
  assert.equal(await recover(steps('setError("");'), ...empty), "");
  assert.equal(await recover(steps("", "Back", 'setError("");'), ...empty), "");
  // The entry is gone as well, so asking for it is right.
  assert.equal(await recover(steps("", "Back", 'setAddress("");'), ...empty), "");
  // The next step asking for something else is no error.
  assert.equal(await recover(`<div>{step ? <><h3>Choose shipping</h3><button type="button" onClick={() => setStep(0)}>Express</button></> : <>${typed("")}${go}</>}</div>`, step("fill", "Address", "1 Main Street"), step("press", "Next"), step("expect_text", "Choose shipping")), "");
  const loop = await use("form", '<button type="button" disabled={!valid()}>Go</button>', "const [, setErrors] = useState({});\nconst valid = () => { setErrors({}); return true; };");
  assert.match(loop, /At every width: React runtime error\. Too many re-renders.*\(line 5\)/);
  assert.match(await use("card", "<p>{price()}</p>", "const total = price();\nconst price = () => 1;"), /price is used before it is declared.*\(line 3\)/);
  assert.match(await use("card", '<div><button type="button">One</button><button type="button" onClick={() => { throw Error("private") }}>Two</button></div>'), /^When used: React runtime error/);
  console.log("Visual repair, revalidation, failed revision, clipping, empty and crashing renders passed.");
  // An app built with a component library: drawn inside the app's own provider, dialogs beside the app included.
  const kit = path.join(root, "kit-app");
  const put = (file, code) => { fs.mkdirSync(path.dirname(path.join(kit, file)), { recursive: true }); fs.writeFileSync(path.join(kit, file), code); };
  put("package.json", JSON.stringify({ dependencies: { react: "^18", "react-dom": "^18", "acme-kit": "1" } }));
  put("node_modules/acme-kit/package.json", JSON.stringify({ name: "acme-kit", type: "module", main: "index.js" }));
  put("node_modules/acme-kit/index.js", `import { createContext, createElement as h, useContext, useEffect, useState } from "react"; import { createPortal } from "react-dom";
    const Theme = createContext(null); const use = () => { const t = useContext(Theme); if (!t) throw new Error("no provider"); return t; };
    export const AcmeProvider = ({ theme, children }) => h(Theme.Provider, { value: theme }, children);
    export const Button = (p) => { const t = use(); return h("button", { type: "button", ...p, style: { background: t.primary, width: t.width } }); };
    export const Card = (p) => { use(); return h("div", p); };
    export const Modal = ({ open, children }) => { use(); const [ready, set] = useState(false); useEffect(() => set(false), [open]); return open ? createPortal(h("div", { role: "dialog", onAnimationEnd: () => set(true), style: { animation: "pe-in 1s", opacity: ready ? 1 : 0 } }, h("style", null, "@keyframes pe-in{from{top:0}to{top:0}}"), children), document.body) : null; };`);
  put("src/Home.tsx", `import { Button, Card } from "acme-kit"; export function Home() { return <Card><Button>Go</Button></Card>; }`);
  const main = (width) => `import { useState } from "react"; import { AcmeProvider } from "acme-kit"; import { Home } from "./Home";
    function Root() { const [mode] = useState(() => localStorage.getItem("mode") ?? "#8b1e5b"); return <AcmeProvider theme={{ primary: mode, width: ${width} }}><Home /></AcmeProvider>; }`;
  put("src/main.tsx", main(120));
  const kitCheck = (code) => verifyVisual(kit, path.join(kit, "src/New.tsx"), code, new Map(), "");
  const plain = `import { Button } from "acme-kit"; export default function New() { return <Button>Save</Button>; }`;
  const modal = (press) => `import { useState } from "react"; import { Button, Modal } from "acme-kit"; export default function New() { const [open, setOpen] = useState(false);
    return <div><Button onClick={() => setOpen(true)}>Remove</Button><Modal open={open}><Button onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => { ${press} }}>Delete</Button></Modal></div>; }`;
  const inTheme = await kitCheck(plain);
  assert.equal(inTheme.status, "pass", inTheme.problems.join(" "));
  assert.equal((await kitCheck(modal("setOpen(false)"))).status, "pass");
  const hidden = await kitCheck(modal('throw new Error("private")'));
  assert.equal(hidden.status, "fail", "a crash behind a dialog that Cancel closes is found");
  // The theme is the app's: one that makes buttons too wide shows.
  put("src/main.tsx", main(900));
  assert.match((await kitCheck(plain)).problems.join(" "), /Horizontal overflow/);
  // A provider that can't work alone isn't held against the component, and is said.
  put("src/main.tsx", `import { AcmeProvider } from "acme-kit"; import { Home } from "./Home"; const theme = JSON.parse(document.getElementById("server-data").textContent); export const Root = () => <AcmeProvider theme={theme}><Home /></AcmeProvider>;`);
  const alone = await kitCheck(plain);
  assert.equal(alone.status, "skipped");
  assert.match(alone.note, /drawn without the app's theme/);
} finally {
  globalThis.fetch = original;
  fs.rmSync(root, { recursive: true, force: true });
}
