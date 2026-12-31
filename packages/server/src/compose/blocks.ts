import type { BlockKind } from "@point-edit/core";
import { usesNextApp } from "../code/context.js";
import { projectKits, readElements } from "../design/kits.js";
import { componentFiles } from "../graph/graph.js";
import { ownPart } from "./ownPart.js";
import { addImport, exportKind, importLine } from "./place.js";
import { importFor } from "./ownImport.js";
import { toneOf } from "./tone.js";

/**
 * A card, an accordion, tabs, a modal or a tooltip, with no AI. With the
 * project's own parts when it has them: they're put together the way such parts
 * are named everywhere (a root, its trigger, its content), whichever library
 * they're from, and the checks say which way of writing it is right. Else as
 * plain elements that work by keyboard too, in the project's look.
 */
export type BlockWay = {
  /** What goes on the page. Without it, `code` is a component of its own. */
  jsx?: string;
  code?: (name: string) => string;
  imports: { name: string; line: string }[];
  /** The project's part it's made with. */
  used?: string;
};

const BASES: Record<BlockKind, string[]> = {
  card: ["Card"],
  accordion: ["Accordion", "Collapse"],
  tabs: ["Tabs"],
  modal: ["Dialog", "Modal"],
  tooltip: ["Tooltip"],
};

/** The parts that go with a component, each as it's written: `DialogTitle`, or `Dialog.Title`. */
type Family = { base: string; dotted: boolean; part: (...names: string[]) => string | undefined; kit?: string; /** Its own file. */ code?: string; provider?: string };

function familyOf(root: string, base: string): Family | null {
  const files = componentFiles(root);
  const make = (names: Set<string>, dotted: boolean, more: Partial<Family>): Family => ({
    base, dotted,
    part: (...wanted) => {
      for (const w of wanted) {
        if (names.has(w)) return dotted ? `${base}.${w}` : `${base}${w}`;
        if (w === "Root") return base;
      }
    },
    ...more,
  });
  const own = files.filter((f) => f.facts.defines.has(base) && exportKind(f.code, f.file, base));
  if (own.length > 1) return null;
  if (own.length) {
    const { code, file } = own[0];
    // One that takes nothing inside isn't one to fill.
    if (!/\bchildren\b|\.\.\.\w+|=\s*[A-Z]\w*(?:\.[A-Z]\w*)+/.test(code)) return null;
    const names = [...own[0].facts.defines.keys()].filter((n) => n !== base && n.startsWith(base) && exportKind(code, file, n)).map((n) => n.slice(base.length));
    return make(new Set(names), false, { code, provider: names.includes("Provider") ? `${base}Provider` : undefined });
  }
  for (const kit of projectKits(root)) {
    const types = readElements(root, kit);
    if (!types?.names.includes(base)) continue;
    const inner = types.parts.get(base)?.parts.map((p) => p.slice(base.length + 1)) ?? [];
    if (inner.length) return make(new Set(inner), true, { kit });
    return make(new Set(types.names.filter((n) => n !== base && n.startsWith(base) && /^[A-Z]/.test(n.slice(base.length))).map((n) => n.slice(base.length))), false, { kit });
  }
  return null;
}

const el = (tag: string | undefined, inside: string, attrs = "") => (tag ? `<${tag}${attrs && ` ${attrs}`}>${inside}</${tag}>` : inside);
const TITLE: Record<"card" | "modal", string> = { card: "Card title", modal: "Modal title" };
const SAYS = { card: "Say what this card is about.", modal: "Say what this is about.", tip: "More about this" };
const QUESTIONS = ["First question", "Second question", "Third question"];
const ANSWER = "The answer goes here.";
const TABS = ["First tab", "Second tab", "Third tab"];
const slug = (n: number) => `item-${n + 1}`;

/** Every way the parts might go together. Wrong ones don't pass the checks. */
function withParts(kind: BlockKind, f: Family, buttons: string[], provided: boolean, slots: boolean): string[] {
  const { part } = f;
  const root = part("Root")!;
  // Parts that a flat one, made for this project, already has inside its content.
  const outer = (inside: string) => {
    if (!f.dotted) return inside;
    const back = part("Backdrop", "Overlay");
    return el(part("Portal"), `${back ? `<${back} />` : ""}${el(part("Positioner"), inside)}`);
  };
  /** A trigger is a button already, unless it's told to be the project's. */
  const triggers = (tag: string, words: string) => [...(slots ? buttons : []).flatMap((b) => [`<${tag} asChild>${b}</${tag}>`, `<${tag} render={${b}} />`]), el(tag, words)];

  if (kind === "card") {
    const inside = part("Content", "Body");
    const [title, says] = [part("Title"), part("Description")];
    const heading = el(title, title ? TITLE.card : `<h3>${TITLE.card}</h3>`);
    const header = part("Header");
    return [
      ...(inside ? [el(root, `${el(header, `${heading}${says ? el(says, "A short line about it.") : ""}`)}${el(inside, SAYS.card)}`)] : []),
      el(root, `<h3>${TITLE.card}</h3><p>${SAYS.card}</p>`),
    ];
  }
  if (kind === "accordion") {
    const [item, trigger, content, body, header] = [part("Item"), part("Trigger", "ItemTrigger", "Control", "Button", "Summary"), part("Content", "ItemContent", "Panel", "Details"), part("ItemBody"), f.dotted ? part("Header") : undefined];
    if (item && trigger && content) {
      const items = (valued: boolean) => QUESTIONS.map((q, i) => el(item, `${el(header, el(trigger, q))}${el(content, el(body, ANSWER))}`, valued ? `value="${slug(i)}"` : "")).join("");
      return [true, false].flatMap((valued) => ['type="single" collapsible', "collapsible", ""].map((attrs) => el(root, items(valued), attrs)));
    }
    if (trigger && content) return [el("div", QUESTIONS.map((q) => el(root, `${el(trigger, q)}${el(content, ANSWER)}`)).join(""))];
    return [`<${root} items={[${QUESTIONS.map((q, i) => `{ key: "${slug(i)}", label: "${q}", children: "${ANSWER}" }`).join(", ")}]} />`];
  }
  if (kind === "tabs") {
    const [list, tab, panel] = [part("List"), part("Trigger", "Tab"), part("Content", "Panel")];
    if (list && tab && panel)
      return [el(root, `${el(list, TABS.map((t, i) => el(tab, t, `value="${slug(i)}"`)).join(""))}${TABS.map((t, i) => el(panel, `What the ${t.toLowerCase()} shows.`, `value="${slug(i)}"`)).join("")}`, `defaultValue="${slug(0)}"`)];
    return [`<${root} items={[${TABS.map((t, i) => `{ key: "${slug(i)}", label: "${t}", children: "What the ${t.toLowerCase()} shows." }`).join(", ")}]} />`];
  }
  const [trigger, content] = [part("Trigger"), part("Content", "Popup")];
  if (kind === "modal") {
    const [title, says, header, close] = [part("Title"), part("Description"), part("Header"), f.dotted ? part("Close", "CloseTrigger") : undefined];
    if (!trigger || !content) return [];
    const words = `${title ? el(title, TITLE.modal) : `<h2>${TITLE.modal}</h2>`}${says ? el(says, SAYS.modal) : ""}`;
    const body = f.dotted ? part("Body") : undefined;
    const inside = `${el(header, words)}${says ? "" : el(body, `<p>${SAYS.modal}</p>`)}${close ? el(close, "Close") : ""}`;
    return triggers(trigger, "Open modal").map((t) => el(root, `${t}${outer(el(content, inside))}`));
  }
  if (trigger && content) {
    const wrap = f.provider && !provided ? f.provider : undefined;
    return triggers(trigger, "Hover me").map((t) => el(wrap, el(root, `${t}${outer(el(content, SAYS.tip))}`)));
  }
  return [...buttons, '<button type="button">Hover me</button>'].flatMap((b) => ["label", "content", "title"].map((p) => el(root, b, `${p}="${SAYS.tip}"`)));
}

/** A modal that's opened by the state around it, not by a part of its own. */
function controlled(f: Family, buttons: string[]): ((name: string) => string)[] {
  const { part } = f;
  const plain = f.dotted || !part("Title", "Header");
  const [title, content, body] = plain ? [] : [part("Title", "Header"), part("Content"), part("Body")];
  const back = plain ? undefined : part("Overlay", "Backdrop");
  const says = `<p>${SAYS.modal}</p>`;
  // The title is in the content, or before it.
  const insides = plain ? [says] : body ? [`${back ? `<${back} />` : ""}${el(content, `${el(title, TITLE.modal)}${el(body, says)}`)}`] : [`${el(title, TITLE.modal)}${el(content, says)}`];
  const opens = (buttons.length ? buttons : ['<button type="button">Open modal</button>']).map((b) => b.replace(/^<([\w.]+)/, "<$1 onClick={() => setOpen(true)}"));
  return opens.flatMap((button) => insides.flatMap((inside) => ["open", "isOpen", "opened"].flatMap((shown) => ["onClose", "onCancel"].map((closes) => (name: string) => `import { useState } from "react";

export default function ${name}() {
  const [open, setOpen] = useState(false);
  return (
    <>
      ${button}
      <${f.base} ${shown}={open} ${closes}={() => setOpen(false)}${plain ? ` title="${TITLE.modal}"` : ""}>
        ${inside}
      </${f.base}>
    </>
  );
}
`))));
}

const EDGE = '"1px solid color-mix(in srgb, currentColor 20%, transparent)"';

/** Written out as plain elements. */
function byHand(kind: BlockKind, { root, tailwind, typed, buttons, id }: { root: string; tailwind: boolean; typed: boolean; buttons: (words: string) => { jsx: string; own?: string }[]; id: string }): { jsx?: string; code?: (name: string) => string; own?: string }[] {
  const tone = tailwind ? toneOf(root) : undefined;
  /** Its classes here, or a style where the project has no Tailwind. */
  const look = (classes: string, style = "") => (tailwind ? (classes ? ` className="${classes}"` : "") : style ? ` style={{ ${style} }}` : "");
  const t = tone ?? { card: "", heading: "", text: "", muted: "", button: "", edge: "", divide: "" };
  if (kind === "card")
    return [{ jsx: `<div${look(t.card, `border: ${EDGE}, borderRadius: 12, padding: 20`)}><h3${look(t.heading, "margin: 0")}>${TITLE.card}</h3><p${look(`mt-1 ${t.muted}`)}>${SAYS.card}</p></div>` }];
  if (kind === "accordion")
    return [{ jsx: `<div${look(`${t.divide} rounded-xl ${t.edge}`)}>${QUESTIONS.map((q) => `<details${look("px-4 py-3", `borderBottom: ${EDGE}, padding: "12px 0"`)}><summary${look(`cursor-pointer font-medium ${t.text}`, 'cursor: "pointer"')}>${q}</summary><p${look(`mt-2 ${t.muted}`)}>${ANSWER}</p></details>`).join("")}</div>` }];
  if (kind === "modal")
    return buttons("Open modal").map((open, i) => {
      const close = buttons("Close")[i];
      const opens = typed ? "(e.currentTarget.nextElementSibling as HTMLDialogElement).showModal()" : "e.currentTarget.nextElementSibling.showModal()";
      const does = (jsx: string, run: string) => jsx.replace(/^<([\w.]+)/, `<$1 onClick={(e) => ${run}}`);
      const box = `${t.card} ${t.text} m-auto w-full max-w-md backdrop:bg-black/50`;
      return {
        own: open.own,
        jsx: `<div>${does(open.jsx, opens)}<dialog aria-labelledby="${id}"${look(box, `border: ${EDGE}, borderRadius: 12, padding: 24, margin: "auto", maxWidth: 448`)}><h2 id="${id}"${look(`text-lg ${t.heading}`, "marginTop: 0")}>${TITLE.modal}</h2><p${look(`mt-2 ${t.muted}`)}>${SAYS.modal}</p><div${look("mt-6 flex justify-end", 'display: "flex", justifyContent: "flex-end"')}>${does(close.jsx, 'e.currentTarget.closest("dialog")?.close()')}</div></dialog></div>`,
      };
    });
  if (kind === "tooltip")
    return buttons("Hover me").map(({ jsx, own }) => {
      const described = jsx.replace(/^<([\w.]+)/, `<$1 aria-describedby="${id}"`);
      if (tailwind)
        return { own, jsx: `<span className="group relative inline-flex">${described}<span id="${id}" role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-max max-w-xs -translate-x-1/2 rounded-md bg-slate-900 px-2 py-1 text-xs text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">${SAYS.tip}</span></span>` };
      return { own, code: (name) => `import { useState } from "react";

export default function ${name}() {
  const [shown, setShown] = useState(false);
  return (
    <span
      style={{ position: "relative", display: "inline-flex" }}
      onMouseEnter={() => setShown(true)}
      onMouseLeave={() => setShown(false)}
      onFocus={() => setShown(true)}
      onBlur={() => setShown(false)}
      onKeyDown={(e) => e.key === "Escape" && setShown(false)}
    >
      ${described}
      <span id="${id}" role="tooltip" hidden={!shown} style={{ position: "absolute", bottom: "100%", left: 0, zIndex: 10, marginBottom: 8, padding: "4px 8px", borderRadius: 6, whiteSpace: "nowrap", background: "#0f172a", color: "#fff", fontSize: 12 }}>
        ${SAYS.tip}
      </span>
    </span>
  );
}
` };
    });
  const chosen = tailwind
    ? `className={\`-mb-px border-b-2 px-3 py-2 text-sm font-medium \${open === i ? "border-current ${t.text}" : "border-transparent ${t.muted.replace(/text-sm ?/, "")}"}\`}`
    : 'style={{ padding: "8px 12px", border: "none", borderBottom: `2px solid ${open === i ? "currentColor" : "transparent"}`, background: "none", color: "inherit", font: "inherit", cursor: "pointer" }}';
  return [{ code: (name) => `import { useId, useState${typed ? ", type KeyboardEvent" : ""} } from "react";

const TABS = [
${TABS.map((x) => `  { name: "${x}", text: "What the ${x.toLowerCase()} shows." },`).join("\n")}
];

export default function ${name}() {
  const [open, setOpen] = useState(0);
  const id = useId();

  /** Arrow keys go from tab to tab. */
  const onKeyDown = (e${typed ? ": KeyboardEvent<HTMLDivElement>" : ""}) => {
    const last = TABS.length - 1;
    const next = { ArrowRight: open === last ? 0 : open + 1, ArrowLeft: open === 0 ? last : open - 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setOpen(next);
    e.currentTarget.querySelectorAll${typed ? "<HTMLElement>" : ""}('[role="tab"]')[next]?.focus();
  };

  return (
    <div>
      <div role="tablist" onKeyDown={onKeyDown}${look(`flex ${t.edge.replace(/\bborder\b(?!-)/, "border-b")}`, `display: "flex", borderBottom: ${EDGE}`)}>
        {TABS.map((tab, i) => (
          <button
            key={tab.name}
            type="button"
            role="tab"
            id={\`\${id}-tab-\${i}\`}
            aria-selected={open === i}
            aria-controls={\`\${id}-panel-\${i}\`}
            tabIndex={open === i ? 0 : -1}
            onClick={() => setOpen(i)}
            ${chosen}
          >
            {tab.name}
          </button>
        ))}
      </div>
      {TABS.map((tab, i) => (
        <div key={tab.name} role="tabpanel" id={\`\${id}-panel-\${i}\`} aria-labelledby={\`\${id}-tab-\${i}\`} hidden={open !== i}${look(`py-4 ${t.muted}`, 'padding: "16px 0"')}>
          {tab.text}
        </div>
      ))}
    </div>
  );
}
` }];
}

/** The ways to write a block in `file`, the project's own parts first. */
export function blockWays(root: string, kind: BlockKind, file: string, { tailwind, id }: { tailwind: boolean; id: string }): BlockWay[] {
  const button = (words: string) => ownPart(root, "button", file, words);
  const own = button("x");
  const buttonClass = tailwind ? ` className="${toneOf(root).button}"` : "";
  const buttons = (words: string) => [
    ...(button(words)?.jsx ?? []).slice(0, 1).map((jsx) => ({ jsx, own: own!.name })),
    { jsx: `<button type="button"${buttonClass}>${words}</button>` },
  ];
  /** What it's written with has to be imported, whatever that is. */
  const importsOf = (jsx: string) => {
    const names = [...new Set([...jsx.matchAll(/<([A-Z]\w*)/g)].map(([, n]) => n))];
    const found = names.map((name) => ({ name, line: name === own?.name && own.importText ? own.importText : importFor(root, name, file) }));
    return found.every((f) => f.line !== null) ? found.flatMap((f) => (f.line ? [{ name: f.name, line: f.line }] : [])) : null;
  };
  const ways: BlockWay[] = [];
  const typed = file.endsWith(".tsx");
  const client = usesNextApp(root);
  /** A component of its own, with what it imports. */
  const whole = (code: (name: string) => string, imports: BlockWay["imports"], alive: boolean) => (name: string) => {
    const all = imports.reduce((c, i) => {
      const next = addImport(c, file, i.name, i.line);
      return "error" in next ? c : next.code;
    }, code(name));
    // What answers a press has to run in the browser, which a Next.js page doesn't by itself.
    return client && alive ? `"use client";\n\n${all}` : all;
  };
  const families = BASES[kind].flatMap((base) => familyOf(root, base) ?? []);
  // Of a Dialog and a Modal, the one that has a title is the one to fill.
  const family = families.find((f) => f.part("Title")) ?? families[0];
  if (family) {
    const mine = button(kind === "tooltip" ? "Hover me" : "Open modal")?.jsx.slice(0, 1) ?? [];
    const provided = !!family.provider && componentFiles(root).some((f) => f.code.includes(`<${family.provider}`));
    // Without types nothing says whether a trigger takes a button of ours, unless one here does.
    const slots = typed || componentFiles(root).some((f) => /\basChild\b/.test(f.code));
    for (const jsx of withParts(kind, family, mine, provided, slots)) {
      const imports = importsOf(jsx) ?? kitImports(root, jsx, family.kit, file, own);
      if (imports) ways.push({ jsx, imports, used: family.base });
    }
    if (kind === "modal" && !family.part("Trigger") && typed)
      for (const code of controlled(family, mine)) {
        const imports = importsOf(code("X")) ?? kitImports(root, code("X"), family.kit, file, own);
        if (imports) ways.push({ code: whole(code, imports, true), imports: [], used: family.base });
      }
  }
  for (const { jsx, code, own: used } of byHand(kind, { root, tailwind, typed, buttons, id })) {
    const imports = importsOf(jsx ?? code!("X")) ?? [];
    const own = code ?? ((name: string) => `export default function ${name}() {\n  return (\n    ${jsx}\n  );\n}\n`);
    const alive = Boolean(code) || jsx!.includes("onClick");
    ways.push(code || (client && alive) ? { code: whole(own, imports, alive), imports: [], used } : { jsx, imports, used });
  }
  return ways;
}

/** Parts of a library the project hasn't used yet come from the library itself. */
function kitImports(root: string, jsx: string, kit: string | undefined, file: string, own: ReturnType<typeof ownPart>): BlockWay["imports"] | null {
  if (!kit) return null;
  return [...new Set([...jsx.matchAll(/<([A-Z]\w*)/g)].map(([, n]) => n))].flatMap((name) => {
    if (name === own?.name && !own.importText) return [];
    return [{ name, line: (name === own?.name ? own.importText : importFor(root, name, file)) ?? importLine(name, "named", kit) }];
  });
}
