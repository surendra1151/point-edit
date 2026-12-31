import { POINT_EDIT } from "../config";
import { isMore } from "./notes";
import { isElement, pageDocument } from "./page";

export type SourceLocation = {
  id: string;
  file: string;
  line: number;
  column: number;
  component: string;
};

/** Parses `src/components/Projects.tsx:42:7:ProjectCard`. File paths may contain ':' so parse from the right. */
export function parsePeId(id: string | null | undefined): SourceLocation | null {
  if (!id) return null;
  const parts = id.split(":");
  if (parts.length < 4) return null;
  const component = parts.pop()!;
  const column = Number(parts.pop());
  const line = Number(parts.pop());
  const file = parts.join(":");
  if (!file || Number.isNaN(line) || Number.isNaN(column)) return null;
  return { id, file, line, column, component };
}

export const fileName = (file: string) => file.split("/").pop() ?? file;

export function isOverlayNode(node: EventTarget | null): boolean {
  return isElement(node) && node.closest(`[${POINT_EDIT.overlayAttr}]`) !== null;
}

export function sourceOf(el: Element): SourceLocation | null {
  return parsePeId(el.getAttribute(POINT_EDIT.attr));
}

/** Own source, or the nearest tagged ancestor's (for elements rendered by libraries). */
export function nearestSource(el: Element): { source: SourceLocation | null; own: boolean } {
  const own = sourceOf(el);
  if (own) return { source: own, own: true };
  const tagged = el.parentElement?.closest(`[${POINT_EDIT.attr}]`);
  return { source: tagged ? sourceOf(tagged) : null, own: false };
}

export type ChainEntry = { component: string; root: Element; source: SourceLocation };

/**
 * Component chain from the DOM: walk up tagged ancestors and group runs of the
 * same component. The topmost element of each run is that component's root.
 * Returned outermost first, e.g. App › Projects › ProjectCard.
 */
export function componentChain(el: Element): ChainEntry[] {
  const chain: ChainEntry[] = [];
  let node: Element | null = el;
  while (node) {
    const source = sourceOf(node);
    if (source) {
      const last = chain[chain.length - 1];
      if (last && last.component === source.component) {
        last.root = node;
        last.source = source;
      } else {
        chain.push({ component: source.component, root: node, source });
      }
    }
    node = node.parentElement;
  }
  return chain.reverse();
}

/** Shadow roots that show drafts at full size: their elements are selected, changed and checked like the page's. */
export const draftRoots = new Set<ShadowRoot>();

/** The page, and each draft shown at full size. */
export const scopes = (): (Document | ShadowRoot)[] => [pageDocument(), ...draftRoots];

/** Tagged elements on the page, and in an open draft. */
export function queryTagged(id?: string): Element[] {
  const selector = id === undefined ? `[${POINT_EDIT.attr}]` : `[${POINT_EDIT.attr}="${CSS.escape(id)}"]`;
  return scopes().flatMap((root) => Array.from(root.querySelectorAll(selector)));
}

/** Every element rendered from the same JSX line (e.g. each card in a .map()), once per copy. */
export const instancesOf = (id: string): Element[] => queryTagged(id).filter((el) => !isMore(el));

/** Finds an element of the page again on another one of the same app, such as the one in a frame. Call the answer once that's looked at. */
export function twinOf(el: Element): () => Element | null {
  const from = pageDocument();
  if (el.ownerDocument !== from || el.getRootNode() !== from) return () => (el.isConnected ? el : null);
  if (el === from.body) return () => pageDocument().body;
  const own = el.closest(`[${POINT_EDIT.attr}]`);
  if (!own) return () => null;
  const all = `[${POINT_EDIT.attr}="${CSS.escape(own.getAttribute(POINT_EDIT.attr)!)}"]`;
  const nth = [...from.querySelectorAll(all)].indexOf(own);
  // A library's piece, by its place in the tagged element around it.
  const way: number[] = [];
  for (let at = el; at !== own; at = at.parentElement!) way.unshift([...at.parentElement!.children].indexOf(at));
  return () => way.reduce<Element | null>((at, i) => at?.children[i] ?? null, pageDocument().querySelectorAll(all)[nth] ?? null);
}

/** The draft an element belongs to, when it's in a draft's preview. */
export const draftIdOf = (file: string | undefined) => /(?:^|\/)\.point-edit\/drafts\/([\w-]+)\.[jt]sx$/.exec(file ?? "")?.[1];

export function parentTarget(el: Element): Element | null {
  const parent = el.parentElement;
  return parent && parent !== parent.ownerDocument.documentElement ? parent : null;
}

export function childTarget(el: Element): Element | null {
  return Array.from(el.children).find((c) => !isOverlayNode(c)) ?? null;
}

// ---- Props (from React's fiber; dev builds keep component names) ----

type Fiber = {
  key?: string | null;
  index: number;
  stateNode: unknown;
  child?: Fiber | null;
  sibling?: Fiber | null;
  alternate?: Fiber | null;
  type: unknown;
  memoizedProps: Record<string, unknown> | null;
  return: Fiber | null;
};

type ComponentType = { displayName?: string; name?: string; render?: ComponentType; type?: ComponentType };

function typeName(type: unknown): string | null {
  if (typeof type === "function") {
    const t = type as ComponentType;
    return t.displayName ?? t.name ?? null;
  }
  if (type && typeof type === "object") {
    const t = type as ComponentType; // memo / forwardRef wrappers
    return t.displayName ?? typeName(t.render) ?? typeName(t.type);
  }
  return null;
}

function fiberOf(el: Element): Fiber | null {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  return key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
}

/** Props of the named component instance that rendered this element, if React exposes it. */
export function componentProps(el: Element, component: string): Record<string, unknown> | null {
  let fiber = fiberOf(el)?.return ?? null;
  for (let depth = 0; fiber && depth < 200; depth++, fiber = fiber.return) {
    if (typeName(fiber.type) === component) return fiber.memoizedProps ?? {};
  }
  return null;
}

/** Whether a list made this copy of a component: React knows those by a key. True when it can't be told. */
export function isListed(el: Element): boolean {
  const own = fiberOf(el);
  if (!own) return true;
  // Up to the element it's in: the component, and any fragment or wrapper around it.
  for (let fiber = own.return; fiber && typeof fiber.type !== "string"; fiber = fiber.return) if (fiber.key != null) return true;
  return false;
}

/**
 * The fiber the page shows now. React keeps two of each and an element can
 * hold the older one, whose place in a list is from before the last change.
 */
function currentOf(fiber: Fiber): Fiber {
  const path = [fiber];
  while (path[0].return) path.unshift(path[0].return);
  let now = (path[0].stateNode as { current?: Fiber } | null)?.current;
  for (const at of path.slice(1)) {
    let child = now?.child;
    while (child && child !== at && child !== at.alternate) child = child.sibling;
    if (!child) return fiber;
    now = child;
  }
  return now ?? fiber;
}

/**
 * The list item an element is, or is in: the outer element of the item, its
 * place in the list, and the key React knows it by.
 */
export function listedIn(el: Element): { root: Element; index: number; key: string } | null {
  let root = el;
  let fiber = fiberOf(el);
  for (let depth = 0; fiber && depth < 200; depth++, fiber = fiber.return) {
    if (typeof fiber.type === "string" && isElement(fiber.stateNode)) root = fiber.stateNode;
    if (fiber.key != null) return sourceOf(root) ? { root, index: currentOf(fiber).index, key: fiber.key } : null;
  }
  return null;
}

/** Is `el` all that `root` shows: only wrappers in between, with nothing next to it? */
export function isAllOf(root: Element, el: Element): boolean {
  for (let at: Element | null = el; at && at !== root; at = at.parentElement) {
    const parent: Element | null = at.parentElement;
    if (!parent || Array.from(parent.childNodes).some((n) => n !== at && (n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && n.textContent?.trim())))) return false;
  }
  return root.contains(el);
}

/** Short, safe, one-line preview of a prop value. */
export function previewValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return JSON.stringify(value.length > 60 ? `${value.slice(0, 57)}…` : value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "function") return `ƒ ${(value as { name?: string }).name || "anonymous"}()`;
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (typeof value === "object") {
    if ("$$typeof" in value) return "<ReactElement />";
    return `{ ${Object.keys(value).slice(0, 4).join(", ")}${Object.keys(value).length > 4 ? ", …" : ""} }`;
  }
  return typeof value;
}
