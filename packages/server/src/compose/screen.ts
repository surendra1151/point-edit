import type { Page } from "playwright";

/**
 * Writes a page down for someone who can't see it: one line for each thing on
 * screen, with its state and look next to it, and each piece of text by itself.
 * A badge next to a word must not read as one phrase with it.
 */

/** How to read it, for a prompt. */
export const SCREEN_FORMAT = `Screens are written down with one line for each thing, indented under what it is in. Text in quotes is what is shown; quotes with "|" between them are separate pieces of text next to each other. Brackets hold states and looks, such as [checked], [not checked], [partly checked], [disabled], [selected], [current], [expanded], [bold], [red background]. A state that isn't there doesn't apply.`;

type Thing = { role: string; name: string; value: string; marks: string[]; kids: Thing[] };

// Runs inside the browser.
function inspect(): string[] {
  const frame = document.querySelector("[data-frame]") ?? document.body;
  const tidy = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const names = new Map<string, string>();
  /** A color as a person says it. "" when it can't be seen. */
  const colorName = (css: string): string => {
    const known = names.get(css);
    if (known !== undefined) return known;
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = "#000";
    canvas.fillStyle = css;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = Array.from(canvas.getImageData(0, 0, 1, 1).data);
    const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
    const spread = most - least;
    let name = "";
    if (a > 25) {
      if (spread < 18) name = least > 235 ? "white" : most < 60 ? "black" : "grey";
      else {
        const hue = (most === r ? ((g - b) / spread + 6) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4) * 60;
        name = hue < 15 || hue >= 345 ? "red" : hue < 42 ? "orange" : hue < 68 ? "yellow" : hue < 170 ? "green" : hue < 255 ? "blue" : hue < 292 ? "purple" : "pink";
      }
    }
    names.set(css, name);
    return name;
  };
  const plainText = colorName(getComputedStyle(frame).color);
  const TAGS: Record<string, string> = {
    A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", UL: "list", OL: "list", LI: "listitem", TABLE: "table", TR: "row", TH: "columnheader", TD: "cell",
    FIELDSET: "group", DIALOG: "dialog", ARTICLE: "article", NAV: "navigation", PROGRESS: "progressbar", METER: "meter", IMG: "img", SUMMARY: "summary", OUTPUT: "status",
    H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading",
  };
  const INPUTS: Record<string, string> = { checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox", button: "button", submit: "button", reset: "button", image: "button" };
  const FIELDS = new Set(["textbox", "searchbox", "spinbutton", "slider", "combobox"]);
  const TICKS = new Set(["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"]);
  /** Told in one line, with all their text as their name. */
  const WHOLE = new Set([...Array.from(FIELDS), ...Array.from(TICKS), "button", "link", "tab", "option", "menuitem", "heading", "img", "progressbar", "meter", "summary"]);

  const roleOf = (el: Element): string => {
    const given = el.getAttribute("role")?.trim().split(/\s+/)[0];
    if (given) return given === "presentation" || given === "none" || given === "generic" ? "" : given;
    if (el.tagName === "INPUT") return INPUTS[(el as HTMLInputElement).type] ?? "textbox";
    if (el.tagName === "A") return el.hasAttribute("href") ? "link" : "";
    if (el.tagName === "SECTION" || el.tagName === "FORM") return el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") ? "region" : "";
    if (el.localName === "svg") return el.hasAttribute("aria-label") ? "img" : "";
    return TAGS[el.tagName] ?? "";
  };
  const seen = (el: Element) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  /** The text in it, without that of controls when it is a label. */
  const textIn = (node: Node, label = false): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof Element) || /^(?:SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName) || (label && node.matches("input,select,textarea,button")) || !node.checkVisibility()) return "";
    if (node instanceof HTMLImageElement) return node.alt;
    const inner = Array.from(node.childNodes).map((n) => textIn(n, label)).join("");
    return getComputedStyle(node).display.startsWith("inline") ? inner : ` ${inner} `;
  };
  const nameOf = (el: Element, role: string): string => {
    const by = el.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => tidy(document.getElementById(id)?.textContent)).join(" ");
    const labels = Array.from((el as HTMLInputElement).labels ?? []).map((l) => tidy(textIn(l, true))).join(" ");
    const own = el instanceof HTMLInputElement && role === "button" ? el.value : el instanceof HTMLImageElement ? el.alt : "";
    const legend = el instanceof HTMLFieldSetElement ? tidy(el.querySelector("legend")?.textContent) : "";
    return tidy(by) || tidy(el.getAttribute("aria-label")) || labels || own || legend || (WHOLE.has(role) && !FIELDS.has(role) ? tidy(textIn(el)) : "") || tidy(el.getAttribute("placeholder")) || tidy(el.getAttribute("title"));
  };
  const statesOf = (el: Element, role: string): string[] => {
    const aria = (name: string) => el.getAttribute(`aria-${name}`);
    const out: string[] = [];
    if (TICKS.has(role)) {
      const input = el as HTMLInputElement;
      const native = el instanceof HTMLInputElement;
      out.push((native && input.indeterminate) || aria("checked") === "mixed" ? "partly checked" : (native ? input.checked : aria("checked") === "true") ? "checked" : "not checked");
    }
    if (aria("pressed")) out.push(aria("pressed") === "true" ? "pressed" : aria("pressed") === "mixed" ? "partly pressed" : "not pressed");
    if (aria("selected") === "true") out.push("selected");
    if (role === "tab" && aria("selected") !== "true") out.push("not selected");
    if (aria("current") && aria("current") !== "false") out.push("current");
    if (aria("expanded")) out.push(aria("expanded") === "true" ? "expanded" : "collapsed");
    if (el.tagName === "SUMMARY") out.push((el.parentElement as HTMLDetailsElement).open ? "expanded" : "collapsed");
    if (aria("sort") && aria("sort") !== "none") out.push(`sorted ${aria("sort")}`);
    if (aria("invalid") && aria("invalid") !== "false") out.push("invalid");
    if (aria("busy") === "true") out.push("busy");
    if (el.matches(":disabled") || aria("disabled") === "true") out.push("disabled");
    if ((el as HTMLInputElement).readOnly) out.push("read-only");
    if (el instanceof HTMLInputElement && el.type === "password") out.push("characters hidden");
    return out;
  };
  /** What sets it apart: only what isn't usual for such a thing. */
  const looksOf = (el: Element, role: string): string[] => {
    const css = getComputedStyle(el);
    const out: string[] = [];
    if (!/^(?:button|heading|columnheader)$/.test(role) && Number(css.fontWeight) >= 600) out.push("bold");
    const text = colorName(css.color);
    if (role !== "button" && text && text !== plainText && text !== "grey") out.push(`${text} text`);
    const back = colorName(css.backgroundColor);
    if (back && back !== "white" && !(FIELDS.has(role) || TICKS.has(role))) out.push(`${back} background`);
    if (FIELDS.has(role) && colorName(css.borderTopColor) === "red" && css.borderTopStyle !== "none") out.push("red border");
    for (let e: Element | null = el; e && e !== frame; e = e.parentElement) if (getComputedStyle(e).textDecorationLine.includes("line-through")) { out.push("struck through"); break; }
    return out;
  };
  const quote = (text: string) => JSON.stringify(text.length > 400 ? `${text.slice(0, 400)}… (the rest is left out here)` : text);
  const tag = (marks: string[]) => (marks.length ? ` ${[...new Set(marks)].map((m) => `[${m}]`).join(" ")}` : "");

  /** Reads what is in `el` into `into`. Text next to each other stays on one line, in pieces. */
  const read = (el: Element, into: Thing[]) => {
    let pieces: string[] = [];
    const flush = () => {
      if (pieces.length) into.push({ role: "text", name: "", value: pieces.join(" | "), marks: [], kids: [] });
      pieces = [];
    };
    const visit = (parent: Element) => {
      let own = "";
      const say = () => {
        const text = tidy(own);
        own = "";
        const role = roleOf(parent);
        // A field already goes by the text of its label.
        const labelled = parent.closest("label")?.control;
        if (labelled && nameOf(labelled, roleOf(labelled)) === text) return;
        // What contains the text tells its own look once, not for each text in it.
        if (text) pieces.push(quote(text) + (role && parent === el ? "" : tag(looksOf(parent, ""))));
      };
      for (const node of Array.from(parent.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) own += node.textContent;
        if (!(node instanceof Element) || /^(?:SCRIPT|STYLE|TEMPLATE|HEAD|META)$/.test(node.tagName) || !seen(node)) continue;
        say();
        const role = roleOf(node);
        const css = getComputedStyle(node);
        const inline = css.display.startsWith("inline") && !/flex|grid/.test(getComputedStyle(parent).display);
        if (role) {
          flush();
          const thing: Thing = { role, name: nameOf(node, role), value: "", marks: [...statesOf(node, role), ...looksOf(node, role)], kids: [] };
          if (node instanceof HTMLSelectElement) {
            const chosen = Array.from(node.selectedOptions).map((o) => tidy(o.label));
            const options = Array.from(node.options);
            thing.value = `shows ${chosen.map(quote).join(", ") || "nothing"}, options: ${options.slice(0, 40).map((o) => quote(tidy(o.label)) + (o.disabled ? " [disabled]" : "")).join(", ")}${options.length > 40 ? ` and ${options.length - 40} more` : ""}`;
          } else if (FIELDS.has(role)) thing.value = `contains ${quote((node as HTMLInputElement).value ?? node.getAttribute("aria-valuetext") ?? node.getAttribute("aria-valuenow") ?? textIn(node))}`;
          else if (role === "progressbar" || role === "meter") thing.value = quote(node.getAttribute("aria-valuetext") ?? String(node.getAttribute("aria-valuenow") ?? (node as HTMLProgressElement).value ?? ""));
          else if (WHOLE.has(role)) {
            const text = tidy(textIn(node));
            if (text && text !== thing.name) thing.value = `shows ${quote(text)}`;
          } else read(node, thing.kids);
          into.push(thing);
        } else if (inline) visit(node);
        else {
          flush();
          const box = colorName(css.backgroundColor);
          const only = Array.from(node.children).length === 0;
          if (box && !/white|grey|black/.test(box) && !only) {
            const thing: Thing = { role: "box", name: "", value: "", marks: [`${box} background`], kids: [] };
            read(node, thing.kids);
            into.push(thing);
          } else {
            visit(node);
            flush();
          }
        }
      }
      say();
    };
    visit(el);
    flush();
  };
  const things: Thing[] = [];
  read(document.body, things);

  const lines: string[] = [];
  const write = (thing: Thing, depth: number) => {
    const { role, name, marks, kids } = thing;
    let value = thing.value;
    let inside = kids;
    // One text says all there is in it; so do the cells of a plain row.
    if (kids.length === 1 && kids[0].role === "text") [value, inside] = [kids[0].value, []];
    else if (role === "row" && kids.length && kids.every((k) => /^(?:cell|gridcell|columnheader|rowheader)$/.test(k.role) && !k.name && (!k.kids.length || (k.kids.length === 1 && k.kids[0].role === "text"))))
      [value, inside] = [kids.map((k) => (k.kids[0]?.value ?? "(empty)") + tag(k.marks)).join(" | "), []];
    else if (/^(?:cell|gridcell|listitem)$/.test(role) && !kids.length) value = "(empty)";
    lines.push(`${"  ".repeat(depth)}- ${role}${name ? ` ${quote(name)}` : ""}${tag(marks)}${value ? `${role === "text" ? "" : ":"} ${value}` : inside.length ? ":" : ""}`);
    for (const kid of inside) write(kid, depth + 1);
  };
  for (const thing of things) write(thing, 0);
  const directed = Array.from(frame.querySelectorAll("[dir]")).find((e) => e.checkVisibility()) ?? frame;
  if (getComputedStyle(directed).direction === "rtl") lines.push("- text direction: right to left");
  const at = document.activeElement;
  if (at && at !== document.body) lines.push(`- focus is on: ${nameOf(at, roleOf(at)).slice(0, 80) || tidy(at.textContent).slice(0, 80) || at.localName}`);
  return lines;
}

export const readScreen = async (page: Page): Promise<string> => (await page.evaluate(inspect)).join("\n");

const FOLD = 60;

/** `- button "Save"` of a line, and the rest: its states, looks and value. Undefined without a name. */
const parts = (line: string) => /^\s*(- [\w-]+ "(?:[^"\\]|\\.)*")(.*)$/.exec(line);

/**
 * The whole screen after a step: "*" at what is new or different, with what it was before, and what is gone
 * below it. "" when nothing changed. `short` only counts the lines that stayed the same.
 */
export function changes(before: string, after: string, short = false): string {
  if (before === after) return "";
  const x = before.split("\n"), y = after.split("\n");
  const common = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) common[i][j] = x[i] === y[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const now: { text: string; fresh: boolean }[] = [];
  const gone: string[] = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      now.push({ text: y[j++], fresh: false });
      i++;
    } else if (j < y.length && (i >= x.length || common[i][j + 1] >= common[i + 1][j])) now.push({ text: y[j++], fresh: true });
    else gone.push(x[i++]);
  }
  // The same control in another state is one line: its old line below would read as if it were still so.
  const text = now.map((line) => {
    const is = line.fresh ? parts(line.text) : undefined;
    if (!is || /^\s*- (?:text|focus)\b/.test(line.text)) return line.text;
    const alike = gone.flatMap((l, n) => (parts(l)?.[1] === is[1] ? [n] : []));
    if (alike.length !== 1) return line.text;
    // Only what differs: its states when they changed, its value when that did.
    const split = (rest: string) => /^((?: \[[^\]]*\])*):?(.*)$/s.exec(rest)!.slice(1).map((p) => p.trim());
    const [had, has] = [split(parts(gone.splice(alike[0], 1)[0])![2]), split(is[2])];
    const was = [had[0] !== has[0] && (had[0] || "none of those states"), had[1] !== has[1] && (had[1] || "nothing more")].filter(Boolean).join(", ");
    return `${line.text} (before: ${was})`;
  });
  // On a long screen, what stayed far from any change is only counted.
  const near = (k: number) => short ? now[k].fresh : now.length <= FOLD || now.slice(Math.max(0, k - 4), k + 5).some((l) => l.fresh) || !/^\s/.test(now[k].text);
  const out: string[] = [];
  let left = 0;
  const count = () => {
    if (left) out.push(`  (${left} more lines stayed the same)`);
    left = 0;
  };
  now.forEach((line, k) => {
    if (!near(k)) return void left++;
    count();
    out.push(`${line.fresh ? "* " : "  "}${text[k]}`);
  });
  count();
  return [...out, ...gone.map((l) => `gone: ${l.trim()}`)].join("\n");
}

/** Whether something other than the focus is different. */
export const isChange = (changed: string) => changed.split("\n").some((l) => /^(?:\* |gone: )/.test(l) && !/- focus is on:/.test(l));
