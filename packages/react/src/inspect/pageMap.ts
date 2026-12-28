import { pageDocument } from "./page";
import { POINT_EDIT } from "../config";
import { fileName, nearestSource, sourceOf, type SourceLocation } from "./componentInfo";

/**
 * The page map: the page split into parts, either by what you see (UI
 * elements) or by the React components that render it. Both views are built
 * from the DOM plus the plugin's data-pe-id tags, so they work on production
 * builds too.
 */

export type MapView = "ui" | "components";

export type MapNode = {
  /** Stable while the page keeps its shape; used for React keys and expand state. */
  key: string;
  label: string;
  /** Secondary text: a file:line for components, a text excerpt for UI elements. */
  detail?: string;
  kind: string;
  /** One entry per instance on the page (e.g. 6 cards from one JSX line). */
  elements: Element[];
  /** A component's other outer elements, when it returns a fragment. */
  parts?: Element[];
  source: SourceLocation | null;
  /** No instance takes up space (display: none, closed menus, collapsed panels). */
  hidden: boolean;
  children: MapNode[];
};

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "LINK", "META"]);

const skip = (el: Element) => SKIP_TAGS.has(el.tagName) || el.hasAttribute(POINT_EDIT.overlayAttr);

const isRendered = (el: Element) => el.getClientRects().length > 0;

function excerpt(el: Element, max = 28): string {
  const value = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** `ProjectCard` → `Project card`. */
export function humanize(name: string): string {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/** Group siblings that share a key (same component and JSX line) into one row with a count. */
function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Components view
// ---------------------------------------------------------------------------

type Instance = {
  component: string;
  /** Its outer elements: one, or several when it returns a fragment. */
  roots: Element[];
  source: SourceLocation;
  children: Instance[];
};

/** The outer element that stands for a component: the one with the most in it, so a toast next to a section doesn't. */
const mainRoot = ({ roots }: Instance): Element => {
  const size = (el: Element) => (isRendered(el) ? el.getElementsByTagName("*").length : -1);
  return roots.length < 2 ? roots[0] : roots.reduce((a, b) => (size(b) > size(a) ? b : a));
};

/**
 * Walk the DOM once. A tagged element whose component differs from the
 * enclosing one starts a new component instance; untagged elements (library
 * markup) pass their tagged descendants up to the enclosing instance.
 */
export function buildComponentTree(root: Element = pageDocument().body): MapNode[] {
  const top: Instance[] = [];

  const walk = (el: Element, parent: Instance | null) => {
    if (skip(el)) return;
    let current = parent;
    const source = sourceOf(el);
    if (source && (!parent || parent.component !== source.component)) {
      const list = parent ? parent.children : top;
      // Another outer element right after, from another line: the same component returned a fragment.
      const last = list[list.length - 1];
      const continues =
        last?.component === source.component &&
        last.source.file === source.file &&
        last.roots[0].parentElement === el.parentElement &&
        !last.roots.some((r) => sourceOf(r)?.id === source.id);
      if (continues) {
        last.roots.push(el);
        current = last;
      } else {
        current = { component: source.component, roots: [el], source, children: [] };
        list.push(current);
      }
    }
    for (const child of Array.from(el.children)) walk(child, current);
  };
  for (const child of Array.from(root.children)) walk(child, null);

  const toNodes = (instances: Instance[], path: string): MapNode[] =>
    Array.from(groupBy(instances, (i) => `${i.component}@${i.source.id}`)).map(([groupKey, list]) => {
      const first = list[0];
      const key = `${path}/${groupKey}`;
      const elements = list.map(mainRoot);
      const source = sourceOf(elements[0]) ?? first.source;
      return {
        key,
        label: first.component,
        detail: `${fileName(source.file)}:${source.line}`,
        kind: "component",
        elements,
        parts: list.flatMap((i) => i.roots).filter((r) => !elements.includes(r)),
        source,
        hidden: !list.some((i) => i.roots.some(isRendered)),
        // Children of every instance merge, so nested repeats add up (Badge ×6).
        children: toNodes(
          list.flatMap((i) => i.children),
          key,
        ),
      };
    });

  return toNodes(top, "c");
}

// ---------------------------------------------------------------------------
// UI elements view
// ---------------------------------------------------------------------------

type UiClass = { kind: string; label: string; container: boolean; detail?: string };

const LANDMARKS: Record<string, string> = {
  HEADER: "Header",
  NAV: "Navigation",
  MAIN: "Main content",
  ASIDE: "Sidebar",
  FOOTER: "Footer",
  FORM: "Form",
  DIALOG: "Dialog",
};

const ROLE_LANDMARKS: Record<string, string> = {
  navigation: "Navigation",
  banner: "Header",
  main: "Main content",
  complementary: "Sidebar",
  contentinfo: "Footer",
  dialog: "Dialog",
  search: "Search",
};

/** Several siblings rendered from the same JSX line, each with some structure: a card, a row, a tile. */
function isRepeatedBlock(el: Element): boolean {
  const id = el.getAttribute(POINT_EDIT.attr);
  const parent = el.parentElement;
  if (!id || !parent) return false;
  // One with structure makes them all blocks: an empty cell in a row is still a cell.
  const twins = Array.from(parent.children).filter((c) => c.getAttribute(POINT_EDIT.attr) === id);
  return twins.length >= 2 && twins.some((t) => t.querySelectorAll("*").length >= 3);
}

function blockLabel(el: Element): string {
  const own = sourceOf(el);
  const parentSource = el.parentElement ? nearestSource(el.parentElement).source : null;
  // A component of its own (ProjectCard inside ProjectGrid) names the block.
  if (own && own.component !== parentSource?.component) return humanize(own.component);
  if (el.tagName === "LI") return "List item";
  if (el.tagName === "TR") return "Table row";
  return "Card";
}

function classify(el: Element): UiClass | null {
  const tag = el.tagName.toUpperCase();
  const role = el.getAttribute("role");
  const aria = el.getAttribute("aria-label") ?? "";

  if (tag === "INPUT") {
    const input = el as HTMLInputElement;
    if (input.type === "hidden") return null;
    const hint = `${input.type} ${input.name} ${input.placeholder} ${aria}`;
    if (input.type === "search" || role === "searchbox" || /search/i.test(hint)) {
      return { kind: "search", label: "Search bar", container: false, detail: input.placeholder || undefined };
    }
    if (input.type === "checkbox") return { kind: "control", label: "Checkbox", container: false };
    if (input.type === "radio") return { kind: "control", label: "Radio button", container: false };
    return { kind: "input", label: "Input", container: false, detail: input.placeholder || aria || undefined };
  }
  if (tag === "TEXTAREA") return { kind: "input", label: "Text area", container: false };
  if (tag === "SELECT") return { kind: "input", label: "Dropdown", container: false };
  if (tag === "BUTTON" || role === "button") {
    const name = aria || excerpt(el);
    if (/filter/i.test(name)) return { kind: "button", label: "Filter button", container: false };
    if (/sort/i.test(name)) return { kind: "button", label: "Sort button", container: false };
    return { kind: "button", label: "Button", container: false, detail: name || undefined };
  }
  if (tag === "A") return { kind: "link", label: "Link", container: false, detail: aria || excerpt(el) || undefined };
  if (/^H[1-3]$/.test(tag)) return { kind: "heading", label: "Heading", container: false, detail: excerpt(el) };
  if (tag === "IMG")
    return { kind: "media", label: "Image", container: false, detail: (el as HTMLImageElement).alt || undefined };
  if (tag === "VIDEO") return { kind: "media", label: "Video", container: false };
  if (tag === "CANVAS") return { kind: "media", label: "Canvas (3D or chart)", container: false };
  if (tag === "SVG") {
    const r = el.getBoundingClientRect();
    return r.width >= 80 && r.height >= 60 ? { kind: "media", label: "Chart or graphic", container: false } : null;
  }
  if (tag === "TABLE") return { kind: "table", label: "Table", container: true };

  const landmark = LANDMARKS[tag] ?? (role ? ROLE_LANDMARKS[role] : undefined);
  if (landmark) return { kind: "region", label: landmark, container: true };

  if (isRepeatedBlock(el)) return { kind: "block", label: blockLabel(el), container: true };

  if (tag === "SECTION" || tag === "ARTICLE") {
    const heading = el.querySelector("h1, h2, h3");
    return { kind: "region", label: "Section", container: true, detail: heading ? excerpt(heading) : undefined };
  }
  return null;
}

type RawUi = UiClass & { el: Element; children: RawUi[] };

export function buildUiTree(root: Element = pageDocument().body): MapNode[] {
  const top: RawUi[] = [];

  const walk = (el: Element, parent: RawUi | null) => {
    if (skip(el)) return;
    const found = classify(el);
    if (found) {
      const raw: RawUi = { ...found, el, children: [] };
      (parent ? parent.children : top).push(raw);
      if (found.container) for (const child of Array.from(el.children)) walk(child, raw);
      return;
    }
    for (const child of Array.from(el.children)) walk(child, parent);
  };
  for (const child of Array.from(root.children)) walk(child, null);

  const toNodes = (items: RawUi[], path: string): MapNode[] =>
    Array.from(groupBy(items, (i) => `${i.kind}:${i.label}:${i.el.getAttribute(POINT_EDIT.attr) ?? i.el.tagName}`)).map(
      ([groupKey, list]) => {
        const first = list[0];
        const key = `${path}/${groupKey}`;
        return {
          key,
          label: first.label,
          // A shared detail (one heading text) only makes sense for a single instance.
          detail: list.length === 1 ? first.detail : undefined,
          kind: first.kind,
          elements: list.map((i) => i.el),
          source: nearestSource(first.el).source,
          hidden: !list.some((i) => isRendered(i.el)),
          children: toNodes(
            list.flatMap((i) => i.children),
            key,
          ),
        };
      },
    );

  return toNodes(top, "u");
}

export function buildPageMap(view: MapView): MapNode[] {
  return view === "ui" ? buildUiTree() : buildComponentTree();
}

// ---------------------------------------------------------------------------
// Search and selection helpers
// ---------------------------------------------------------------------------

/** Keep nodes that match the query, plus the ancestors of any match. */
export function filterTree(nodes: MapNode[], query: string): MapNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: MapNode[] = [];
  for (const node of nodes) {
    const children = filterTree(node.children, q);
    const hit =
      node.label.toLowerCase().includes(q) ||
      (node.detail?.toLowerCase().includes(q) ?? false) ||
      (node.source?.file.toLowerCase().includes(q) ?? false);
    if (hit || children.length > 0) out.push({ ...node, children: hit ? node.children : children });
  }
  return out;
}

/**
 * The row that best represents an element: an exact instance match wins,
 * otherwise the deepest row whose instance contains it. Returns the path of
 * keys from the top so the map can expand to it.
 */
export function findPath(nodes: MapNode[], el: Element): string[] {
  let best: string[] = [];
  let bestExact = false;
  const visit = (list: MapNode[], path: string[]) => {
    for (const node of list) {
      const exact = node.elements.includes(el);
      const contains = exact || [...node.elements, ...(node.parts ?? [])].some((e) => e.contains(el));
      if (!contains) continue;
      const here = [...path, node.key];
      if ((exact && (!bestExact || here.length > best.length)) || (!bestExact && here.length > best.length)) {
        best = here;
        bestExact = exact;
      }
      visit(node.children, here);
    }
  };
  visit(nodes, []);
  return best;
}
