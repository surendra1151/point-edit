import { NOTES_KEY, type ComponentNote, type ComponentNotes } from "@point-edit/core";
import { POINT_EDIT } from "../config";
import { isElement, onPageChange, pageDocument } from "./page";

/**
 * Elements that a component library draws carry no tag: the project writes
 * `<Button>`, and the library makes the `<button>`. On the dev server the Vite
 * plugin notes where each component is written, by its props object. React
 * keeps those same props in its tree, so here the outer elements each noted
 * component drew get the tag that plain elements are written with, and
 * everything else in Dev Mode works on them the same way.
 */

type Fiber = {
  tag: number;
  type: unknown;
  /** The type as written, before React unwraps it. */
  elementType: unknown;
  stateNode: unknown;
  memoizedProps: Record<string, unknown> | null;
  pendingProps: Record<string, unknown> | null;
  child: Fiber | null;
  sibling: Fiber | null;
  return: Fiber | null;
};

/** React's own number for a portal, the same in React 18 and 19. */
const PORTAL = 4;
/** Not parts of the page anyone could point at. */
const UNSEEN = /^(?:html|head|body|script|style|link|meta|title|base|noscript|template)$/;
/** Between two readings of the page, and this many times as long as the last one took: it never costs an app that keeps drawing much. */
const GAP_MS = 100;
const SHARE = 20;
/** React may draw a while after a component is noted. */
const SETTLED_MS = 600;

/** The notes are kept by the page a scope is on: the app in a frame has its own. */
const worldOf = (scope: Node) => ((scope.ownerDocument ?? (scope as Document)).defaultView ?? globalThis) as unknown as Record<string, unknown>;
const notesOf = (scope: Node) => worldOf(scope)[NOTES_KEY] as ComponentNotes | undefined;

type Marked = ComponentNote & { /** Its component drew another outer element first, such as a field before its menu. */ more: boolean };
let marked = new Map<Element, Marked>();

/** The component tag an element was drawn by, such as `Menu.Item`, when it's the outer element of a noted component. */
export const drawnBy = (el: Element): string | undefined => marked.get(el)?.tag;
/** A further outer element of a component that is counted already. */
export const isMore = (el: Element): boolean => marked.get(el)?.more ?? false;

const isPlainObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** Every React tree in `scope`, as it is on the page now. */
function treesIn(scope: ParentNode): Fiber[] {
  const trees: Fiber[] = [];
  const look = (el: object) => {
    for (const key of Object.keys(el)) {
      if (!key.startsWith("__reactContainer$")) continue;
      // The container keeps the tree's first root node. Its `current` is the one being shown.
      const root = ((el as Record<string, Fiber | null>)[key]?.stateNode ?? null) as { current?: Fiber } | null;
      if (root?.current) trees.push(root.current);
    }
  };
  if (scope.nodeType === Node.DOCUMENT_NODE) look(scope);
  for (const el of scope.querySelectorAll("*")) look(el);
  return trees;
}

/** Dev Mode's own part of the app's tree. */
function isOverlayPortal(fiber: Fiber): boolean {
  const { containerInfo } = (fiber.stateNode ?? {}) as { containerInfo?: Node };
  const root = containerInfo?.getRootNode?.();
  return Boolean(root && "host" in root && (root as ShadowRoot).host.hasAttribute(POINT_EDIT.overlayAttr));
}

type Around = { note: ComponentNote; drew: boolean } | null;

type Given = { type: unknown; props: Record<string, unknown>; note: ComponentNote };
/** The nearest noted component above, and the noted elements it was given that haven't been met yet. */
type Holder = { props: object; given?: Given[] } | null;

/** The noted elements passed to a component: its children, and props such as `icon`. */
function givenTo(props: object, at: ComponentNotes["at"]): Given[] {
  const out: Given[] = [];
  const look = (value: unknown, depth: number) => {
    if (!isPlainObject(value) || depth > 3) return;
    if (Array.isArray(value)) return value.forEach((v) => look(v, depth + 1));
    const element = value as Partial<Given>;
    if (!("$$typeof" in value) || !isPlainObject(element.props)) return;
    const note = at.get(element.props);
    if (note) out.push({ type: element.type, props: element.props, note });
  };
  for (const value of Object.values(props)) look(value, 0);
  return out;
}

/** What a component adds to or merges into a child it copies: handlers, styles, refs. */
const MERGED = /^(?:className|style|ref|on[A-Z].*)$/;

/**
 * Some components draw a copy of what they're given, with props added: a form
 * item gives its field a value. The copy has a props object of its own, and
 * no note, but it's the same component with the same props otherwise.
 */
function copyOf(fiber: Fiber, holder: Holder, at: ComponentNotes["at"]): ComponentNote | undefined {
  if (!holder || !fiber.memoizedProps) return undefined;
  const given = (holder.given ??= givenTo(holder.props, at));
  const now = fiber.memoizedProps;
  const i = given.findIndex(
    (g) => g.type === fiber.elementType && Object.keys(g.props).every((k) => k in now && (now[k] === g.props[k] || MERGED.test(k))),
  );
  // Each is drawn once: another of its kind is the component's own.
  return i < 0 ? undefined : given.splice(i, 1)[0].note;
}

/** Walks a tree from the top, so it only meets what's shown, and collects each noted component's outer elements. */
function collect(tree: Fiber, at: ComponentNotes["at"], found: Map<Element, Marked>) {
  // Not recursive: an app's tree can be thousands deep.
  const todo: [Fiber, Around, Holder, Around][] = tree.child ? [[tree.child, null, null, null]] : [];
  while (todo.length) {
    // `from` is the nearest noted component, also inside the elements it drew.
    const [fiber, around, holder, from] = todo.pop()!;
    if (fiber.sibling) todo.push([fiber.sibling, around, holder, from]);
    if (fiber.tag === PORTAL && isOverlayPortal(fiber)) continue;
    let inside = around;
    let holds = holder;
    let nearest = from;
    // A menu opened from inside a component's own element shows elsewhere on the page: it's another outer part of it.
    if (fiber.tag === PORTAL) inside = around ?? from;
    else if (typeof fiber.type === "string") {
      const el = fiber.stateNode;
      if (isElement(el) && !UNSEEN.test(fiber.type)) {
        if (around && !fiber.memoizedProps?.[POINT_EDIT.attr]) {
          found.set(el, { ...around.note, more: around.drew });
          around.drew = true;
        }
        inside = null;
      }
    } else {
      const { memoizedProps, pendingProps } = fiber;
      // React hands some components a copy with defaults filled in; the original is kept beside it.
      const own = [memoizedProps, pendingProps].find((p) => isPlainObject(p) && at.has(p));
      const note = own ? at.get(own) : copyOf(fiber, holder, at);
      if (own && holder?.given) holder.given = holder.given.filter((g) => g.props !== own);
      if (note) {
        inside = nearest = { note, drew: false };
        holds = isPlainObject(memoizedProps) ? { props: memoizedProps } : null;
      }
    }
    if (fiber.child) todo.push([fiber.child, inside, holds, nearest]);
  }
}

/** Brings the marks up to date with what React shows now. */
export function markNow(scopes: Iterable<ParentNode>): void {
  const found = new Map<Element, Marked>();
  let any = false;
  for (const scope of scopes) {
    const at = notesOf(scope)?.at;
    if (!at) continue;
    any = true;
    for (const tree of treesIn(scope)) collect(tree, at, found);
  }
  if (!any) return;
  // Only what differs is touched, so an unchanged page sees no changes at all.
  for (const [el, was] of marked)
    if (!found.has(el) && el.getAttribute(POINT_EDIT.attr) === was.id) el.removeAttribute(POINT_EDIT.attr);
  for (const [el, { id }] of found) if (el.getAttribute(POINT_EDIT.attr) !== id) el.setAttribute(POINT_EDIT.attr, id);
  marked = found;
}

/** Keeps the marks fresh while Dev Mode is open, for menus that open later and elements React uses again. Returns the stop. */
export function watchNotes(scopes: () => Iterable<ParentNode>): () => void {
  let stop = watchPage(scopes);
  const off = onPageChange(() => {
    stop();
    return () => void (stop = watchPage(scopes));
  }, true);
  return () => {
    off();
    stop();
  };
}

function watchPage(scopes: () => Iterable<ParentNode>): () => void {
  const page = pageDocument();
  let timer = 0;
  let settled = 0;
  let last = 0;
  let took = 0;
  const run = () => {
    timer = 0;
    const from = performance.now();
    markNow(scopes());
    last = performance.now();
    took = last - from;
    // What it just wrote itself is nothing new.
    observer.takeRecords();
  };
  const soon = () => {
    if (!timer) timer = window.setTimeout(run, Math.max(0, last + Math.max(GAP_MS, took * SHARE) - performance.now()));
  };
  const observer = new MutationObserver(soon);
  // Attributes: a saved file moves tags to other lines without adding anything.
  observer.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: [POINT_EDIT.attr] });
  // A component drawn anew may reuse its elements and change nothing on the page but the line it came from.
  const store = (worldOf(page)[NOTES_KEY] ??= { at: new WeakMap() }) as ComponentNotes;
  store.on = () => {
    soon();
    window.clearTimeout(settled);
    settled = window.setTimeout(soon, SETTLED_MS);
  };
  run();
  return () => {
    observer.disconnect();
    store.on = undefined;
    window.clearTimeout(timer);
    window.clearTimeout(settled);
    for (const [el, was] of marked) if (el.getAttribute(POINT_EDIT.attr) === was.id) el.removeAttribute(POINT_EDIT.attr);
    marked = new Map();
  };
}

/** More pieces than this and it's a table or a chart, where one piece is worth pointing at. */
const SMALL = 30;

/**
 * What a click on a library's piece means: the label inside a button is the
 * button. Pieces of something big, such as a table's cells, stay themselves.
 */
export function wholeOf(el: Element): Element {
  if (el.hasAttribute(POINT_EDIT.attr)) return el;
  const whole = el.parentElement?.closest(`[${POINT_EDIT.attr}]`);
  if (!whole || !marked.has(whole)) return el;
  let pieces = 0;
  for (const inner of whole.querySelectorAll(`*:not([${POINT_EDIT.attr}])`))
    if (inner.closest(`[${POINT_EDIT.attr}]`) === whole && ++pieces > SMALL) return el;
  return whole;
}

/** The text an element shows as its own: written right in it or, in a library's component, in the pieces it made around it. */
export function ownText(el: Element): Text | null {
  for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return node as Text;
  if (!marked.has(el)) return null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let only: Text | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.data.trim() || node.parentElement?.closest(`[${POINT_EDIT.attr}]`) !== el) continue;
    // Several, such as a label and a description: which one is meant isn't known.
    if (only) return null;
    only = node;
  }
  return only;
}
