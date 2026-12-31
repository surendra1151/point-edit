import { cantGo, LAYER_ATTR, type GroupLayout, type PlacePosition } from "@point-edit/core";
import { POINT_EDIT } from "../../config";
import { listedIn, sourceOf } from "../../inspect/componentInfo";
import { kindName } from "../../inspect/title";
import { drawnBy, isMore } from "../../inspect/notes";
import { readSaved, save } from "../../inspect/storage";
import { carryOf, copiesOf, flowsAcross, holderOf, LEAF, nameOf, tagged, taggedAt, tagsUp, type Carry, type Insertion } from "./elements";

/**
 * The layers of what's open: its elements as the code nests them, for
 * picking, ordering, naming and locking them without hunting on the picture.
 */

export type Layer = {
  el: Element;
  /** Stays the same while the page redraws. */
  key: string;
  label: string;
  /** The start of what it says, or the first words of a list's item. */
  text: string;
  component: boolean;
  /** Itself and the others the same code shows beside it, such as each item of a list. */
  copies: Element[];
  children: Layer[];
};

const idOf = (el: Element) => el.getAttribute(POINT_EDIT.attr) ?? "";
const ownerOf = (el: Element) => {
  const at = sourceOf(el);
  return at && `${at.file}#${at.component}`;
};
/** The layer's own name, when it was given one. */
export const layerName = (el: Element) => el.getAttribute(LAYER_ATTR) || null;

/** The first words in it, which tell one item of a list from the next. */
function firstWords(el: Element): string {
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* text */);
  while (walker.nextNode()) {
    const said = walker.currentNode.textContent!.replace(/\s+/g, " ").trim();
    if (said) return said.length > 24 ? `${said.slice(0, 23)}…` : said;
  }
  return "";
}

/** Worked out only as far as it's looked at: a long list's items are many. */
export function layersOf(root: Element): Layer {
  const layer = (el: Element, key: string, copies: Element[], outer: string | null): Layer => {
    const component = ownerOf(el) !== outer;
    let children: Layer[] | undefined;
    const kids = () => (children ??= inside(el, key, ownerOf(el)));
    return {
      el,
      key,
      label: layerName(el) ?? (component ? sourceOf(el)!.component : (drawnBy(el) ?? kindName(el))),
      component,
      copies,
      get children() {
        return kids();
      },
      get text() {
        if (copies.length > 1) return firstWords(el);
        // What holds others would only repeat their words.
        return kids().length ? "" : (/“(.*)”$/.exec(nameOf(el))?.[1] ?? "");
      },
    };
  };
  const inside = (parent: Element, key: string, owner: string | null): Layer[] => {
    const kids: Element[] = [];
    const collect = (el: Element) => {
      for (const child of el.children) {
        if (child.hasAttribute(POINT_EDIT.overlayAttr) || isMore(child)) continue;
        if (tagged(child)) kids.push(child);
        // Something a library drew, with our own parts further in.
        else collect(child);
      }
    };
    collect(parent);
    const alike = new Map<string, Element[]>();
    // A component used several times by hand isn't a list.
    const codes = kids.map((el, i) => (ownerOf(el) === owner || listedIn(el)?.root === el ? idOf(el) : `${idOf(el)}@${i}`));
    kids.forEach((el, i) => alike.set(codes[i], [...(alike.get(codes[i]) ?? []), el]));
    return kids.map((el, i) => layer(el, `${key}/${i}`, alike.get(codes[i])!, owner));
  };
  return layer(root, "0", [root], null);
}

/** The keys down to an element's layer, itself last; empty when it isn't there. */
export function pathTo(layer: Layer, el: Element | null): string[] {
  if (!el || !layer.el.contains(el)) return [];
  if (layer.el === el) return [layer.key];
  for (const child of layer.children) {
    const rest = pathTo(child, el);
    if (rest.length) return [layer.key, ...rest];
  }
  // Something with no row of its own, such as what a library draws.
  return [layer.key];
}

/** The layers whose name, tag or words match, with what holds them. */
export function matching(layer: Layer, query: string): Layer | null {
  const q = query.trim().toLowerCase();
  if (!q) return layer;
  const children = layer.children.map((c) => matching(c, q)).filter((c): c is Layer => c !== null);
  const own = `${layer.label} ${layer.el.tagName} ${layer.text}`.toLowerCase().includes(q);
  const { el, key, label, component, copies, text } = layer;
  return own || children.length ? { el, key, label, component, copies, text, children } : null;
}

// ── Locks ─────────────────────────────────────────────────────────────────────

/** Locks are this browser's own: they stop slips of the hand on the canvas, and never go in the code. */
const LOCKS = "pe:locks";
let locks: Set<string> | undefined;
const saved = () => {
  if (!locks) {
    try {
      locks = new Set(JSON.parse(readSaved(LOCKS) ?? "[]") as string[]);
    } catch {
      locks = new Set();
    }
  }
  return locks;
};
/** Names an element by what it is, not its line, which moves with every edit above it. */
const lockKey = (el: Element) => {
  const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent?.trim()).join(" ");
  return [ownerOf(el), el.tagName, layerName(el), el.id, el.getAttribute("class"), own].join("|");
};
/** The outermost locked element an element is, or is in. */
export function lockedAt(el: Element | null): Element | null {
  if (!saved().size) return null;
  let found: Element | null = null;
  for (let at = el; at; at = at.parentElement) if (tagged(at) && saved().has(lockKey(at))) found = at;
  return found;
}
export function setLocked(el: Element, on: boolean) {
  if (on) saved().add(lockKey(el));
  else saved().delete(lockKey(el));
  save(LOCKS, JSON.stringify([...saved()].slice(-500)));
}
/** What a click means where something is locked: whatever is behind it. */
export const unlocked = (el: Element | null): Element | null => {
  const lock = lockedAt(el);
  return lock ? taggedAt(lock.parentElement) : el;
};

// ── Where things go ───────────────────────────────────────────────────────────

const LOCKED = "That's locked. Unlock it in Layers first";

/** Why these can't go in a container, or null when nothing here says so. */
export function barred(holder: Element, carried: Carry[], parts: Element[] = []): string | null {
  if (lockedAt(holder)) return LOCKED;
  if (parts.some((p) => p.contains(holder))) return "They can't go inside themselves";
  for (const { top, within, own } of carried) {
    if (own?.contains(holder)) return `${sourceOf(own)?.component ?? "It"} can't go inside itself`;
    const why = cantGo(tagsUp(holder), top, within);
    if (why) return why;
  }
  return null;
}

/** A place for several parts, or in something locked: the same place, or why not. */
export function allowed(at: Insertion, parts: Element[] = [], carry?: Carry): Insertion {
  if (at.refused) return at;
  const holder = holderOf(at);
  const why = holder && barred(holder, carry ? [carry] : parts.map(carryOf), parts);
  return why ? { ...at, free: undefined, loose: undefined, refused: true, why } : at;
}

/** Whether something can be dropped into it in the tree. */
export const canHold = (el: Element) => !LEAF.has(el.tagName.toUpperCase());

/** Dropping `parts` on a layer: the same rules as on the picture, without its geometry. */
export function placeAt(layer: Layer, position: PlacePosition, parts: Element[]): Insertion {
  const beside = position === "before" || position === "after";
  // Beside what a list repeats is beside the list, but for another of its items.
  const fellow = parts.length === 1 && layer.copies.includes(parts[0]);
  const listed = beside && layer.copies.length > 1 && !fellow;
  const anchor = listed ? layer.copies[position === "after" ? layer.copies.length - 1 : 0] : layer.el;
  const r = anchor.getBoundingClientRect();
  const at: Insertion = {
    anchor,
    position,
    line: { left: r.left, top: r.top, width: r.width, height: r.height },
    ...(listed && { outside: true }),
  };
  return allowed({ ...at, copies: copiesOf(at) }, parts);
}

const HOLDERS = /^(?:DIV|SECTION|ARTICLE|ASIDE|HEADER|FOOTER|MAIN|NAV|SPAN)$/;
export const canUngroup = (el: Element) => HOLDERS.test(el.tagName) && !drawnBy(el) && el.childNodes.length > 0;

/** Containers with nothing in them, which can't be seen on the page. Only ones that look like room for something. */
export function emptyIn(root: Element): Element[] {
  return [root, ...root.querySelectorAll(`[${POINT_EDIT.attr}]`)].filter((el) => {
    if (!HOLDERS.test(el.tagName) || el.childElementCount || el.textContent?.trim() || !tagged(el)) return false;
    const { width, height } = el.getBoundingClientRect();
    if (width < 40 || height < 24) return false;
    const s = getComputedStyle(el);
    const clear = /^(?:transparent|rgba\(\d+, ?\d+, ?\d+, ?0\)|)$/.test(s.backgroundColor);
    return /flex|grid/.test(s.display) && clear && !(s.backgroundImage && s.backgroundImage !== "none");
  });
}

/** How a group has to lay out its parts for them to stay as they are. */
export function groupLayout(parts: Element[]): GroupLayout {
  const parent = parts[0].parentElement;
  if (!parent) return { flow: "plain" };
  const s = getComputedStyle(parent);
  const px = (v: string) => Math.round(parseFloat(v) || 0);
  const inOrder = Array.from(parent.children).filter((k) => parts.includes(k));
  const boxes = inOrder.map((el) => el.getBoundingClientRect());
  if (/flex/.test(s.display)) {
    const row = !/column/.test(s.flexDirection);
    const align = { "flex-start": "start", start: "start", center: "center", "flex-end": "end", end: "end", baseline: "baseline" }[s.alignItems] as GroupLayout["align"];
    return {
      flow: row ? "row" : "column",
      gap: px(row ? s.columnGap : s.rowGap),
      align,
      wrap: (row && s.flexWrap === "wrap") || undefined,
      reverse: /reverse/.test(s.flexDirection) || undefined,
    };
  }
  if (/grid/.test(s.display)) return flowsAcross(boxes) ? { flow: "row", gap: px(s.columnGap), wrap: true } : { flow: "column", gap: px(s.rowGap) };
  // Space between children set on their parent doesn't reach inside the group.
  if (/(?:^|\s)space-y-/.test(parent.getAttribute("class") ?? "") && boxes.length > 1)
    return { flow: "column", gap: Math.max(0, Math.round(boxes[1].top - boxes[0].bottom)) };
  return { flow: "plain" };
}
