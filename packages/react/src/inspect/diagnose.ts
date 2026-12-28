import { isHtml, pageWindow } from "./page";
import type { Patch } from "@point-edit/core";
import { POINT_EDIT } from "../config";
import { describe } from "../overlay/describe";
import { fileName, isOverlayNode, nearestSource } from "./componentInfo";
import { previewed } from "../patch/apply";
import { contrastOf } from "./contrast";
import { coveredByCopy } from "./twins";
import { compareLayers, compareSpec, cssIndex, ruleOrigin, specificity, type CssIndex, type IndexedRule } from "./cssIndex";
import { parseUtility, type Utility } from "./utilities";

/**
 * CSS Detective: explains why an element looks wrong, in terms of the classes
 * and source lines that cause it. Every check reads the live page (computed
 * styles, the CSS rules that match, layout boxes), so it works on whatever the
 * app renders, not just the JSX.
 */

export type Severity = "problem" | "warning" | "info";

export type CheckId = "conflicts" | "missing" | "overridden" | "inactive" | "stacking" | "truncate" | "clipping" | "contrast";

export const CHECKS: { id: CheckId; label: string }[] = [
  { id: "conflicts", label: "Conflicting Tailwind classes" },
  { id: "missing", label: "Classes with no CSS" },
  { id: "overridden", label: "Styles overridden by other CSS" },
  { id: "inactive", label: "Styles that have no effect" },
  { id: "stacking", label: "Covered or trapped by z-index" },
  { id: "truncate", label: "Flex text that won't truncate" },
  { id: "clipping", label: "Cut off by overflow" },
  { id: "contrast", label: "Text contrast" },
];

/** A fix the overlay can preview: a ready patch, or a request for the AI. Applied to `target`. */
export type Fix =
  | { kind: "patch"; label: string; target: Element; patch: Patch }
  | { kind: "ai"; label: string; target: Element; prompt: string };

export type Finding = {
  check: CheckId;
  severity: Severity;
  title: string;
  detail: string;
  /** Classes the finding is about, shown as chips. */
  classes?: string[];
  /** Another element the finding is about (the ancestor that clips, the element on top…). */
  related?: { el: Element; label: string };
  fix?: Fix;
};

const SEVERITY_RANK: Record<Severity, number> = { problem: 0, warning: 1, info: 2 };

/** `ProjectCard <div> · ProjectGrid.tsx:19` or a plain `div.card` description. */
export function elementLabel(el: Element): string {
  const { source } = nearestSource(el);
  const tag = `<${el.tagName.toLowerCase()}>`;
  return source ? `${source.component} ${tag} · ${fileName(source.file)}:${source.line}` : describe(el);
}

const classList = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

const patch = (summary: string, ops: Patch["ops"]): Patch => ({ summary, ops, note: "" });

// ── Conflicting classes ─────────────────────────────────────────────────────

/** The class whose rule comes last in the stylesheet (the one that wins), when we can tell. */
function lastInCss(index: CssIndex, names: string[]): string | null {
  let best: string | null = null;
  let bestOrder = -1;
  for (const name of names) {
    for (const r of index.rules) {
      if (r.onlyClass === name && r.order > bestOrder) {
        bestOrder = r.order;
        best = name;
      }
    }
  }
  return best;
}

function conflicts(el: Element, utilities: Utility[], index: CssIndex): Finding[] {
  const groups = new Map<string, Utility[]>();
  for (const u of utilities) {
    const key = `${u.variants}|${u.key}`;
    groups.set(key, [...(groups.get(key) ?? []), u]);
  }
  const out: Finding[] = [];
  for (const group of groups.values()) {
    const names = [...new Set(group.map((u) => u.className))];
    if (names.length < 2) continue;
    const winner = lastInCss(index, names);
    const lastWritten = names[names.length - 1];
    const losers = names.filter((n) => n !== winner);
    const list = names.map((n) => `\`${n}\``).join(" and ");
    let detail = `${list} both set ${group[0].label}${group[0].variants ? ` (${group[0].variants})` : ""}.`;
    if (winner) {
      detail += ` \`${winner}\` wins because its CSS comes later in the stylesheet; the order in className doesn't matter.`;
      if (winner !== lastWritten) detail += ` That's why \`${lastWritten}\`, written last, seems to be ignored.`;
    } else {
      detail += " Which one wins depends on stylesheet order, not className order.";
    }
    out.push({
      check: "conflicts",
      severity: "warning",
      title: `Conflicting ${group[0].label} classes`,
      detail,
      classes: names,
      fix: winner
        ? {
            kind: "patch",
            label: `Remove ${losers.join(", ")}`,
            target: el,
            patch: patch(`Remove ${losers.join(", ")}, which ${winner} overrides`, [{ op: "removeClass", classes: losers }]),
          }
        : undefined,
    });
  }
  return out;
}

// ── Classes with no CSS ─────────────────────────────────────────────────────

function missing(utilities: Utility[], index: CssIndex): Finding[] {
  if (!index.tailwind) return [];
  const names = utilities.filter((u) => !index.known.has(u.className)).map((u) => u.className);
  if (names.length === 0) return [];
  return [
    {
      check: "missing",
      severity: "warning",
      title: names.length === 1 ? `No CSS for ${names[0]}` : `${names.length} classes have no CSS`,
      detail:
        "These look like Tailwind classes, but the page has no CSS for them, so they do nothing. Check the spelling, or " +
        "whether the class name is built at runtime (like `bg-${color}-500`): Tailwind only generates classes it finds written out in full in your source.",
      classes: names,
    },
  ];
}

// ── Overridden styles ───────────────────────────────────────────────────────

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

/** Does `other` beat `utility` for a property? Importance, then layer, then specificity, then order. */
function beats(el: Element, other: IndexedRule, otherImportant: boolean, utility: IndexedRule, utilityImportant: boolean, index: CssIndex) {
  if (otherImportant !== utilityImportant) return otherImportant;
  const order = compareLayers(other.layer, utility.layer, index.layerRank);
  if (order !== 0) return otherImportant ? order < 0 : order > 0; // !important reverses layer order.
  const spec = compareSpec(specificity(el, other.rule.selectorText), specificity(el, utility.rule.selectorText));
  if (spec !== 0) return spec > 0;
  return other.order > utility.order;
}

function overridden(el: Element, index: CssIndex): Finding[] {
  const own = new Set(classList(el));
  const matching = index.rules.filter((r) => !r.inactive && safeMatches(el, r.rule.selectorText));
  const inline = (el as HTMLElement).style;
  const ours = previewed(el);
  const reports = new Map<string, { by: string; why: string; classes: Set<string>; props: Set<string> }>();

  const report = (key: string, by: string, why: string, cls: string, prop: string) => {
    const entry = reports.get(key) ?? { by, why, classes: new Set(), props: new Set() };
    entry.classes.add(cls);
    entry.props.add(prop);
    reports.set(key, entry);
  };

  for (const utility of matching) {
    const cls = utility.onlyClass;
    if (!cls || !own.has(cls)) continue;
    const style = utility.rule.style;
    for (let i = 0; i < style.length; i++) {
      const prop = style[i];
      if (prop.startsWith("--")) continue;
      const important = style.getPropertyPriority(prop) === "important";

      if (inline?.getPropertyValue(prop) && !important) {
        if (ours.has(prop)) continue; // The preview of a change, not something in the code.
        report("inline", "the element's inline style", "Inline styles beat every class.", cls, prop);
        continue;
      }
      for (const other of matching) {
        if (other === utility || !other.rule.style.getPropertyValue(prop)) continue;
        // Two of the element's own utilities fighting is the "conflicts" check.
        if (other.onlyClass && own.has(other.onlyClass) && other.layer === utility.layer) continue;
        // The same value from another rule changes nothing.
        if (other.rule.style.getPropertyValue(prop) === style.getPropertyValue(prop)) continue;
        const otherImportant = other.rule.style.getPropertyPriority(prop) === "important";
        if (!beats(el, other, otherImportant, utility, important, index)) continue;
        const selector = other.rule.selectorText.length > 60 ? `${other.rule.selectorText.slice(0, 59)}…` : other.rule.selectorText;
        const why =
          otherImportant && !important
            ? "It uses !important."
            : other.layer === null && utility.layer !== null
              ? "It's plain CSS outside any @layer, and unlayered CSS beats every Tailwind layer. Move it into @layer base or @layer components."
              : "Its selector is more specific or comes later.";
        report(`rule:${other.order}`, `\`${selector}\` in ${ruleOrigin(other.rule)}`, why, cls, prop);
        break;
      }
    }
  }

  return [...reports.values()].map((r) => ({
    check: "overridden",
    severity: "problem",
    title: `${[...r.classes].join(", ")} ${r.classes.size === 1 ? "is" : "are"} overridden`,
    detail: `${[...r.props].slice(0, 4).join(", ")}${r.props.size > 4 ? "…" : ""} comes from ${r.by} instead. ${r.why}`,
    classes: [...r.classes],
  }));
}

// ── Styles that do nothing ──────────────────────────────────────────────────

const FLEXISH = /^(inline-)?(flex|grid)$/;

function inactive(el: Element, utilities: Utility[]): Finding[] {
  const style = getComputedStyle(el);
  const parent = el.parentElement;
  const parentDisplay = parent ? getComputedStyle(parent).display : "block";
  const plain = utilities.filter((u) => !u.variants);
  const byKey = (keys: string[]) => plain.filter((u) => keys.includes(u.key)).map((u) => u.className);
  const out: Finding[] = [];

  const layout = byKey(["justify-content", "align-items", "align-content", "gap", "gap-x", "gap-y", "flex-direction", "flex-wrap"]);
  if (layout.length && !FLEXISH.test(style.display)) {
    out.push({
      check: "inactive",
      severity: "warning",
      title: `${layout.join(", ")} ${layout.length === 1 ? "does" : "do"} nothing here`,
      detail: `They only work on a flex or grid container, and this element is display: ${style.display}.`,
      classes: layout,
      fix: { kind: "patch", label: "Add flex", target: el, patch: patch("Make it a flex container", [{ op: "addClass", classes: ["flex"] }]) },
    });
  }

  const grid = byKey(["grid-template-columns", "grid-template-rows"]);
  if (grid.length && !/grid/.test(style.display)) {
    out.push({
      check: "inactive",
      severity: "warning",
      title: `${grid.join(", ")} ${grid.length === 1 ? "does" : "do"} nothing here`,
      detail: `Grid columns and rows need display: grid; this element is display: ${style.display}.`,
      classes: grid,
      fix: { kind: "patch", label: "Add grid", target: el, patch: patch("Make it a grid", [{ op: "addClass", classes: ["grid"] }]) },
    });
  }

  const z = byKey(["z-index"]);
  if (z.length && style.position === "static" && !FLEXISH.test(parentDisplay)) {
    out.push({
      check: "inactive",
      severity: "warning",
      title: `${z.join(", ")} does nothing here`,
      detail: "z-index only works on positioned elements (or flex and grid children), and this element is position: static.",
      classes: z,
      fix: { kind: "patch", label: "Add relative", target: el, patch: patch("Position it so z-index applies", [{ op: "addClass", classes: ["relative"] }]) },
    });
  }

  const offsets = byKey(["inset", "inset-x", "inset-y", "top", "right", "bottom", "left", "start", "end"]);
  if (offsets.length && style.position === "static") {
    out.push({
      check: "inactive",
      severity: "warning",
      title: `${offsets.join(", ")} ${offsets.length === 1 ? "does" : "do"} nothing here`,
      detail: "Offsets like top and left need position: relative, absolute, fixed or sticky. This element is position: static.",
      classes: offsets,
    });
  }

  const flexItem = byKey(["flex", "grow", "shrink", "flex-basis", "align-self"]);
  if (flexItem.length && parent && !FLEXISH.test(parentDisplay)) {
    out.push({
      check: "inactive",
      severity: "warning",
      title: `${flexItem.join(", ")} ${flexItem.length === 1 ? "does" : "do"} nothing here`,
      detail: `They size an element inside a flex container, but its parent is display: ${parentDisplay}.`,
      classes: flexItem,
      related: { el: parent, label: elementLabel(parent) },
      fix: { kind: "patch", label: "Make parent flex", target: parent, patch: patch("Make it a flex container", [{ op: "addClass", classes: ["flex"] }]) },
    });
  }

  const sizes = byKey(["w", "h", "min-w", "min-h", "max-w", "max-h", "size"]);
  const replaced = ["IMG", "VIDEO", "CANVAS", "INPUT", "SELECT", "TEXTAREA", "BUTTON", "IFRAME", "svg"].includes(el.tagName);
  if (sizes.length && style.display === "inline" && !replaced) {
    out.push({
      check: "inactive",
      severity: "warning",
      title: `${sizes.join(", ")} ${sizes.length === 1 ? "does" : "do"} nothing here`,
      detail: "Width and height are ignored on inline elements like this <" + el.tagName.toLowerCase() + ">.",
      classes: sizes,
      fix: { kind: "patch", label: "Add inline-block", target: el, patch: patch("Let width and height apply", [{ op: "addClass", classes: ["inline-block"] }]) },
    });
  }

  return out;
}

// ── Covered, and z-index trapped in a stacking context ──────────────────────

/** Why an element starts a new stacking context, or null if it doesn't. */
export function stackingReason(el: Element): string | null {
  const s = getComputedStyle(el);
  const parent = el.parentElement;
  const parentDisplay = parent ? getComputedStyle(parent).display : "";
  if (s.position === "fixed" || s.position === "sticky") return `position: ${s.position}`;
  if (s.zIndex !== "auto" && (s.position !== "static" || FLEXISH.test(parentDisplay))) return `z-index: ${s.zIndex}`;
  if (Number(s.opacity) < 1) return `opacity: ${s.opacity}`;
  if (s.transform !== "none") return "a transform";
  if (s.translate !== "none" || s.scale !== "none" || s.rotate !== "none") return "a transform";
  if (s.filter !== "none") return "a filter";
  if (s.backdropFilter && s.backdropFilter !== "none") return "a backdrop filter";
  if (s.isolation === "isolate") return "isolation: isolate";
  if (s.mixBlendMode !== "normal") return `mix-blend-mode: ${s.mixBlendMode}`;
  if (s.clipPath !== "none") return "a clip-path";
  if (s.mask && s.mask !== "none") return "a mask";
  if (s.perspective !== "none") return "perspective";
  if (/transform|opacity|filter|perspective/.test(s.willChange)) return `will-change: ${s.willChange}`;
  if (/paint|layout|strict|content/.test(s.contain)) return `contain: ${s.contain}`;
  return null;
}

/** Put on the page by something else, such as a browser extension: nothing from the app's code in it, around it or beside it. */
function isForeign(el: Element): boolean {
  const { body, documentElement } = el.ownerDocument;
  let top = el;
  while (top.parentElement && top.parentElement !== body && top.parentElement !== documentElement) top = top.parentElement;
  if (top === body || top === documentElement) return false;
  const tagged = `[${POINT_EDIT.attr}]`;
  return !top.matches(tagged) && !top.querySelector(tagged);
}

function stacking(el: Element): Finding[] {
  const style = getComputedStyle(el);
  const zSet = style.zIndex !== "auto";
  let trap: { el: Element; reason: string } | null = null;
  if (zSet) {
    for (let node = el.parentElement; node && node !== el.ownerDocument.body; node = node.parentElement) {
      const reason = stackingReason(node);
      if (reason) {
        trap = { el: node, reason };
        break;
      }
    }
  }

  // Is something else painted on top of the element's centre?
  let cover: Element | null = null;
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  if (r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < pageWindow().innerWidth && y < pageWindow().innerHeight && style.pointerEvents !== "none") {
    const stack = el.ownerDocument.elementsFromPoint(x, y).filter((n) => !isOverlayNode(n) && (n === el || !isForeign(n)));
    if (stack.includes(el)) {
      const top = stack[0];
      if (top && top !== el && !el.contains(top) && !top.contains(el) && !coveredByCopy(el, stack)) cover = top;
    }
  }

  const trapText = trap
    ? `Its z-index (${style.zIndex}) only orders it inside ${elementLabel(trap.el)}, which starts its own stacking context because of ${trap.reason}. To lift it above the rest of the page, raise that element's z-index or remove what causes it (${trap.reason}).`
    : "";

  if (cover) {
    const coverTagged = cover.closest(`[${POINT_EDIT.attr}]`) ?? cover;
    return [
      {
        check: "stacking",
        severity: "problem",
        title: "Something is on top of it",
        detail: `${elementLabel(coverTagged)} is painted over the middle of this element, so it hides it and takes its clicks. ${trapText || (zSet ? "" : "Give this element position: relative and a z-index, or lower the other one.")}`.trim(),
        related: { el: coverTagged, label: elementLabel(coverTagged) },
        fix: trap
          ? undefined
          : zSet
            ? undefined
            : { kind: "patch", label: "Add relative z-10", target: el, patch: patch("Lift it above what covers it", [{ op: "addClass", classes: ["relative", "z-10"] }]) },
      },
    ];
  }
  if (trap && Number(style.zIndex) >= 10) {
    return [
      {
        check: "stacking",
        severity: "info",
        title: `z-index ${style.zIndex} is local to a parent`,
        detail: trapText,
        related: { el: trap.el, label: elementLabel(trap.el) },
      },
    ];
  }
  return [];
}

// ── Flex text that won't truncate ───────────────────────────────────────────

function truncate(el: Element): Finding[] {
  const style = getComputedStyle(el);
  if (!/nowrap|pre/.test(style.whiteSpace) && style.textWrapMode !== "nowrap") return [];
  // Walk up to the flex item that refuses to shrink because of min-width: auto.
  for (let node: Element | null = el, depth = 0; node && depth < 5; node = node!.parentElement, depth++) {
    const parent = node.parentElement;
    if (!parent) break;
    const ps = getComputedStyle(parent);
    if (!/flex/.test(ps.display) || ps.flexDirection.startsWith("column")) continue;
    const ns = getComputedStyle(node);
    if (ns.minWidth !== "auto" || ns.overflowX !== "visible") return [];
    const overflowing = parent.scrollWidth > parent.clientWidth + 1 || node.scrollWidth > node.clientWidth + 1;
    if (!overflowing) return [];
    const self = node === el;
    return [
      {
        check: "truncate",
        severity: "problem",
        title: "Text pushes its flex row wider instead of truncating",
        detail: `${self ? "This element is" : `${elementLabel(node)} is`} a flex item with min-width: auto, so it won't shrink below its text and the ellipsis never shows. Add min-w-0 to it.`,
        related: self ? undefined : { el: node as Element, label: elementLabel(node as Element) },
        fix: { kind: "patch", label: "Add min-w-0", target: node as Element, patch: patch("Let the flex item shrink so the text truncates", [{ op: "addClass", classes: ["min-w-0"] }]) },
      },
    ];
  }
  return [];
}

// ── Cut off by overflow ─────────────────────────────────────────────────────

function clipping(el: Element): Finding[] {
  const out: Finding[] = [];
  const style = getComputedStyle(el);
  const intentional = style.textOverflow === "ellipsis" || (style.webkitLineClamp && style.webkitLineClamp !== "none");
  const hides = (v: string) => v === "hidden" || v === "clip";

  // Its own content cut off.
  if (!intentional && isHtml(el) && el.tagName !== "IMG") {
    const y = hides(style.overflowY) ? el.scrollHeight - el.clientHeight : 0;
    const x = hides(style.overflowX) ? el.scrollWidth - el.clientWidth : 0;
    if (y > 1 || x > 1) {
      out.push({
        check: "clipping",
        severity: "warning",
        title: "Its own content is cut off",
        detail: `${Math.round(Math.max(x, y))}px of content is hidden by its overflow: ${hides(style.overflowY) ? style.overflowY : style.overflowX}. Remove the overflow class or give it more room.`,
      });
    }
  }

  // Cut off by an ancestor.
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return out;
  for (let node = el.parentElement; node && node !== el.ownerDocument.documentElement; node = node!.parentElement) {
    const s = getComputedStyle(node);
    const clipX = hides(s.overflowX);
    const clipY = hides(s.overflowY);
    if (!clipX && !clipY) continue;
    const a = node.getBoundingClientRect();
    const cutX = clipX ? Math.max(0, a.left - r.left) + Math.max(0, r.right - a.right) : 0;
    const cutY = clipY ? Math.max(0, a.top - r.top) + Math.max(0, r.bottom - a.bottom) : 0;
    const cut = Math.round(Math.max(cutX, cutY));
    if (cut > 1) {
      out.push({
        check: "clipping",
        severity: "warning",
        title: `${cut}px is cut off by a parent`,
        detail: `${elementLabel(node)} has overflow: ${clipY && cutY >= cutX ? s.overflowY : s.overflowX}, which hides the part of this element outside it. Typical for dropdowns and tooltips: render them in a portal, or move the overflow class.`,
        related: { el: node, label: elementLabel(node) },
      });
    }
    break; // Only the nearest clipping ancestor; it's the one to fix first.
  }
  return out;
}

// ── Contrast ────────────────────────────────────────────────────────────────

function contrast(el: Element): Finding[] {
  const hasText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
  if (!hasText) return [];
  const c = contrastOf(el);
  if (!c || c.passesAA) return [];
  const need = c.largeText ? "3:1" : "4.5:1";
  if (c.approximate) {
    return [
      {
        check: "contrast",
        severity: "info",
        title: `Contrast may be low (≈ ${c.ratio.toFixed(2)}:1)`,
        detail: `A gradient or image sits behind this text, so this uses the nearest solid colour. WCAG AA needs ${need}; check it by eye.`,
      },
    ];
  }
  return [
    {
      check: "contrast",
      severity: "problem",
      title: `Low text contrast: ${c.ratio.toFixed(2)}:1`,
      detail: `WCAG AA needs ${need} for this text size. ${c.fg} on ${c.bg} is hard to read for many people.`,
      fix: {
        kind: "ai",
        label: "Fix with AI",
        target: el,
        prompt: `Raise the text contrast to at least ${need} (WCAG AA) while keeping the design's look`,
      },
    },
  ];
}

// ── Run every check ─────────────────────────────────────────────────────────

export type Diagnosis = { findings: Finding[]; ran: CheckId[] };

export function diagnose(el: Element): Diagnosis {
  const index = cssIndex();
  const utilities = classList(el)
    .map(parseUtility)
    .filter((u): u is Utility => u !== null);

  const runs: [CheckId, () => Finding[]][] = [
    ["overridden", () => overridden(el, index)],
    ["conflicts", () => conflicts(el, utilities, index)],
    ["missing", () => missing(utilities, index)],
    ["inactive", () => inactive(el, utilities)],
    ["stacking", () => stacking(el)],
    ["truncate", () => truncate(el)],
    ["clipping", () => clipping(el)],
    ["contrast", () => contrast(el)],
  ];
  const findings: Finding[] = [];
  const ran: CheckId[] = [];
  for (const [id, run] of runs) {
    try {
      findings.push(...run());
      ran.push(id);
    } catch (error) {
      console.warn(`[point-edit] The ${id} check failed`, error);
    }
  }
  findings.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  return { findings, ran };
}
