import { describe, expect, it } from "vitest";
import { promisesRemoval, startingTexts } from "../src/compose/behavior";
import { livingTexts, wiring } from "../src/compose/wiring";

const component = (body: string, before = "") => `import { useState } from "react";\nimport { Button, Card, Menu, Tooltip } from "kit";\nexport default function Demo() {\n${before}\nreturn ${body};\n}`;
const check = (body: string, topic = "a card", before = "") => wiring(component(body, before), "Demo.tsx", topic).join("\n");

describe("what the request says is there at first", () => {
  it("reads plain statements", () => {
    expect(startingTexts('A wallet with "$50 left".')).toEqual(["$50 left"]);
    expect(startingTexts('A tip jar at 10. Show "Tip: $1.00" and "Total: $11.00".')).toEqual(["Tip: $1.00", "Total: $11.00"]);
    expect(startingTexts('Notes. It starts empty with "Nothing written".')).toEqual(["Nothing written"]);
    expect(startingTexts("A wallet with “$50 left”.")).toEqual(["$50 left"]);
  });
  it("leaves out examples, later states and labels", () => {
    for (const text of [
      'Show the choice as in "2 chosen".', 'When it is full, show "0 places left".', 'After paying it shows "Paid $5".',
      'Show "1 day", "2 days" or "Late".', 'A form with "Name" and "Email".', 'Press "Add 5". Then show "5 added".', "A wallet with $50 left.", "",
    ]) expect(startingTexts(text), text).toEqual([]);
  });
});

it("tries deleting only where the request has it and no undo", () => {
  expect(promisesRemoval("notes people can delete")).toBe(true);
  expect(promisesRemoval("notes people can delete and undo")).toBe(false);
  expect(promisesRemoval("notes")).toBe(false);
});

describe("buttons without a handler", () => {
  it("finds one that can't do anything", () => {
    expect(check('<div><button type="button" className="a">Pay</button></div>')).toMatch(/line 5 \("Pay"\) has no onClick/);
    expect(check("<Card.Root><Button size='sm'>Pay</Button></Card.Root>")).toMatch(/has no onClick/);
  });
  it("leaves alone what may work", () => {
    for (const body of [
      '<button type="button" onClick={pay}>Pay</button>',
      '<form><button type="submit">Pay</button></form>',
      '<form><Button>Pay</Button></form>',
      '<button type="button" disabled>Soon</button>',
      '<button type="button" {...props}>Pay</button>',
      '<Menu.Trigger asChild><Button>Open</Button></Menu.Trigger>',
      '<Menu><Button>Open</Button></Menu>',
      '<div onClick={pick}><button type="button">Pay</button></div>',
      '<Button href="/a">Go</Button>',
      '<Card extra={<Button>More</Button>} />',
    ]) expect(check(body), body).toBe("");
  });
});

describe("a form the browser answers first", () => {
  const topic = 'an invite form that shows "Enter an email" when it is empty';
  const handler = 'const [error, setError] = useState("");\nfunction send(e) { e.preventDefault(); if (!email) { setError("Enter an email"); return; } }';
  const form = (attrs: string, field: string) => `<form ${attrs} onSubmit={send}><label>Email <input ${field} /></label>{error}</form>`;
  it("asks for noValidate", () => {
    for (const field of ["required", 'type="email"', 'pattern=".+"'])
      expect(check(form("", field), topic, handler), field).toMatch(/Add noValidate/);
    expect(check('<Card component="form" onSubmit={send}><Field required /></Card>', topic, handler)).toMatch(/Add noValidate/);
  });
  it("accepts one that answers itself, or isn't asked to", () => {
    expect(check(form("noValidate", "required"), topic, handler)).toBe("");
    expect(check(form("", 'type="text"'), topic, handler)).toBe("");
    expect(check(form("", "required={false}"), topic, handler)).toBe("");
    expect(check(form("", "required"), "an invite form", handler)).toBe("");
    // The message is worked out while rendering, so it shows anyway.
    expect(check(form("", "required"), topic, 'const error = email ? "" : "Enter an email";\nfunction send(e) { e.preventDefault(); if (!error) setSent(true); }')).toBe("");
  });
});

describe("an example typed in as fixed text", () => {
  it("knows which quoted texts follow what the person does", () => {
    for (const text of ["4 parcels", "2 of 6 packed", "Total: $12.50", "Arrives at 9:40", "We'll tell you below $80", "Typed: ***"])
      expect(livingTexts(`A list. Show "${text}".`), text).toEqual([text]);
    for (const text of ["At least 2 letters", "Between 1 and 90 minutes", "Enter a price below $80", "1 parcel", "0 parcels", "Add 15 minutes", "Parcels", "Use a code like AB12", "10:30"])
      expect(livingTexts(`A list. Show "${text}".`), text).toEqual([]);
    // Something it is, not something it shows for now.
    expect(livingTexts('A label that says "Weight: 300 g".')).toEqual([]);
    expect(livingTexts('A lamp for $80. Show "Now only $80".')).toEqual([]);
  });
  it("finds it whole, and accepts a value that is worked out", () => {
    const topic = 'Parcels. Show "4 parcels" and "Arrives at 9:40".';
    const data = "const [parcels, setParcels] = useState([]);";
    expect(check("<h2>4 parcels</h2>", topic, data)).toMatch(/"4 parcels" is typed in as fixed text on line 5/);
    expect(check('<p>{open ? "Arrives at 9:40" : ""}</p>', topic, data)).toMatch(/"Arrives at 9:40" is typed in/);
    expect(check("<h2>{parcels.length} parcels</h2>", topic, data)).toBe("");
    expect(check('<input placeholder="4 parcels" />', topic, data)).toBe("");
    expect(check('<p>{["3 parcels", "4 parcels"].map((n) => <b key={n}>{n}</b>)}</p>', topic, data)).toBe("");
    expect(check('<p>Typed: {code ? "***" : "none"}</p>', 'A keypad. Show "Typed: ***".', 'const [code, setCode] = useState("");')).toMatch(/typed in as fixed text/);
    // Nothing there can change it.
    expect(check("<h2>4 parcels</h2>", topic)).toBe("");
    expect(check("<h2>4 parcels</h2>", topic, "const [open, setOpen] = useState(false);")).toBe("");
  });
});

it("says nothing about code that doesn't parse", () => expect(wiring("export default (", "Demo.tsx", "")).toEqual([]));
