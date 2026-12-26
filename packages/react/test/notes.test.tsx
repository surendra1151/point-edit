// @vitest-environment happy-dom
import { act, cloneElement, forwardRef, memo, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTES_KEY, type ComponentNotes } from "@point-edit/core";
import { instancesOf, nearestSource } from "../src/inspect/componentInfo";
import { drawnBy, markNow, ownText, watchNotes, wholeOf } from "../src/inspect/notes";
import { applyPatch } from "../src/patch/apply";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const store = globalThis as Record<string, unknown>;

/** What the plugin's code does. */
function note<T extends ReactElement>(element: T, line: number, tag: string): T {
  const notes = store[NOTES_KEY] as ComponentNotes;
  notes.at.set(element.props as object, { id: `src/App.tsx:${line}:1:App`, tag });
  notes.on?.();
  return element;
}

// A made-up library: what it draws has no tags.
const Button = forwardRef<HTMLButtonElement, { children?: ReactNode; color?: string }>(({ children }, ref) => (
  <button ref={ref}>
    <span className="inner">
      <span className="label">{children}</span>
    </span>
  </button>
));
const Badge = memo(({ text }: { text: string }) => <b>{text}</b>);
const Field = ({ label, open }: { label: string; open?: boolean }) => (
  <>
    <input aria-label={label} />
    {open && createPortal(<ul><li>One</li></ul>, document.body)}
  </>
);
const Card = ({ children }: { children?: ReactNode }) => <section><div className="body">{children}</div></section>;

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const show = (ui: ReactNode) => act(() => root.render(ui));
const lineOf = (selector: string) => nearestSource(document.querySelector(selector)!).source?.line;
const mark = () => markNow([document]);

beforeEach(() => {
  store[NOTES_KEY] = { at: new WeakMap() };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  mark();
  host.remove();
  delete store[NOTES_KEY];
});

describe("elements a library draws", () => {
  it("get the line their component is written on, and what's inside keeps its own", () => {
    show(note(<Card>{note(<Button>Save</Button>, 3, "Button")}<p data-pe-id="src/App.tsx:4:1:App">Hi</p>{note(<Badge text="New" />, 5, "Badge")}</Card>, 2, "Card"));
    mark();
    expect([lineOf("section"), lineOf("button"), lineOf("p"), lineOf("b")]).toEqual([2, 3, 4, 5]);
    expect(nearestSource(document.querySelector("button")!).own).toBe(true);
    expect(nearestSource(document.querySelector(".label")!)).toMatchObject({ own: false, source: { line: 3 } });
    expect([drawnBy(document.querySelector("button")!), drawnBy(document.querySelector("p")!)]).toEqual(["Button", undefined]);
  });

  it("follow React when it uses an element again for another line", () => {
    const App = ({ first }: { first: boolean }) => (first ? note(<Button>Save</Button>, 3, "Button") : note(<Button>Save</Button>, 9, "Button"));
    show(<App first />);
    const el = document.querySelector("button")!;
    for (const [first, line] of [[true, 3], [false, 9], [true, 3], [false, 9]] as const) {
      show(<App first={first} />);
      mark();
      expect(document.querySelector("button")).toBe(el);
      expect(lineOf("button")).toBe(line);
    }
  });

  it("are right for elements kept from an earlier draw too", () => {
    const kept = [note(<Button>A</Button>, 3, "Button"), note(<Button>B</Button>, 9, "Button")];
    const App = ({ n }: { n: number }) => kept[n];
    for (const n of [0, 1, 0, 1]) {
      show(<App n={n} />);
      mark();
      expect(lineOf("button")).toBe([3, 9][n]);
    }
  });

  it("are counted once per copy, also when a menu opens elsewhere on the page", () => {
    show([1, 2].map((k) => <div key={k}>{note(<Field label={`f${k}`} open />, 7, "Field")}</div>));
    mark();
    expect(lineOf("ul")).toBe(7);
    expect(instancesOf("src/App.tsx:7:1:App").map((el) => el.tagName)).toEqual(["INPUT", "INPUT"]);
  });

  it("include a menu opened from inside the component's own element", () => {
    const Select = ({ open }: { open: boolean }) => (
      <div className="select">
        Role
        {open && createPortal(<ul><li>One</li></ul>, document.body)}
      </div>
    );
    show(note(<Select open />, 6, "Select"));
    mark();
    expect([lineOf(".select"), lineOf("ul")]).toEqual([6, 6]);
    expect(wholeOf(document.querySelector("li")!)).toBe(document.querySelector("ul"));
    expect(instancesOf("src/App.tsx:6:1:App")).toHaveLength(1);
  });

  it("lose the mark when it no longer holds, and all of them when Dev Mode closes", () => {
    const Raw = () => <button>x</button>;
    show(note(<Button>Save</Button>, 3, "Button"));
    const stop = watchNotes(() => [document]);
    expect(document.querySelectorAll("[data-pe-id]")).toHaveLength(1);
    show(<Raw />);
    mark();
    expect(document.querySelectorAll("[data-pe-id]")).toHaveLength(0);
    show(note(<Button>Save</Button>, 3, "Button"));
    mark();
    stop();
    expect(document.querySelectorAll("[data-pe-id]")).toHaveLength(0);
  });

  it("are marked as they appear while Dev Mode is open", async () => {
    let open = (_: boolean) => {};
    const App = () => {
      const [on, set] = useState(false);
      open = set;
      return on ? note(<Field label="x" open />, 7, "Field") : null;
    };
    show(<App />);
    const stop = watchNotes(() => [document]);
    act(() => open(true));
    await new Promise((r) => setTimeout(r, 250));
    expect(lineOf("ul")).toBe(7);
    stop();
  });

  it("are found when a component draws a copy with props added, and its own aren't taken for it", () => {
    const Ask = ({ children }: { children: ReactElement<{ color?: string }> }) => (
      <div id="ask">
        {cloneElement(children, { color: "red" })}
        <Button>OK</Button>
        <Button>Save</Button>
      </div>
    );
    show(note(<Ask>{note(<Button>Save</Button>, 3, "Button")}</Ask>, 2, "Ask"));
    mark();
    expect([...document.querySelectorAll("#ask button")].map((el) => nearestSource(el).source?.line)).toEqual([3, 2, 2]);
  });

  it("fall back to what's around them when a component without a note copies its children", () => {
    const Group = ({ children }: { children: ReactElement<{ color?: string }> }) => <div data-pe-id="src/App.tsx:1:1:App">{cloneElement(children, { color: "red" })}</div>;
    show(<Group>{note(<Button>Save</Button>, 3, "Button")}</Group>);
    mark();
    expect(nearestSource(document.querySelector("button")!)).toMatchObject({ own: false, source: { line: 1 } });
  });

  it("never include Dev Mode itself", () => {
    const overlay = document.body.appendChild(document.createElement("div"));
    overlay.setAttribute("data-pe-overlay", "");
    const into = overlay.attachShadow({ mode: "open" }).appendChild(document.createElement("div"));
    const Dev = () => createPortal(<button>Dev Mode</button>, into);
    show(note(<Dev />, 2, "PointEdit"));
    mark();
    expect(into.querySelector("button")!.hasAttribute("data-pe-id")).toBe(false);
    act(() => root.render(null));
    overlay.remove();
  });
});

describe("a library's pieces", () => {
  it("mean the component they're in, but not the cells of a big one", () => {
    const Table = ({ rows }: { rows: number }) => <table><tbody>{Array.from({ length: rows }, (_, i) => <tr key={i}><td>{i}</td></tr>)}</tbody></table>;
    show(<>{note(<Button>Save</Button>, 3, "Button")}{note(<Table rows={40} />, 4, "Table")}<p data-pe-id="src/App.tsx:5:1:App"><i>x</i></p></>);
    mark();
    expect(wholeOf(document.querySelector(".label")!).tagName).toBe("BUTTON");
    expect(wholeOf(document.querySelector("td")!).tagName).toBe("TD");
    expect(wholeOf(document.querySelector("i")!).tagName).toBe("I");
  });

  it("hold the component's words, unless there are several", () => {
    show(note(<Card>{note(<Button>Save</Button>, 3, "Button")}</Card>, 2, "Card"));
    mark();
    const button = document.querySelector("button")!;
    expect(ownText(button)?.data).toBe("Save");
    expect(ownText(document.querySelector("section")!)).toBeNull();
    const change = applyPatch({ summary: "", note: "", ops: [{ op: "setText", text: "Send" }] }, [button]);
    expect(button.innerHTML).toContain('class="label">Send<');
    change.revert();
    expect(button.textContent).toBe("Save");
  });
});
