import { runtimeConfig } from "../config";

/**
 * Every write Dev Mode makes, newest last, so Cmd/Ctrl+Z undoes them in
 * order: canvas edits, drafts, placed parts, AI code changes, design-system
 * changes, Apply to code and code-editor saves alike. Each entry names what
 * it undoes and which dev server endpoint made it. Kept for the tab, since
 * some writes reload the whole page.
 */

export type UndoEntry = { applyId: string; what: string; endpoint: string };

const KEY = "pe:undo";
const MAX = 30;
/** An entry undone here, so the card that made it can show that. */
export const UNDONE_EVENT = "pe:undone";
export const REDONE_EVENT = "pe:redone";
export type UndoneDetail = { applyId: string; response: Record<string, unknown> };

const listeners = new Set<() => void>();
let entries: UndoEntry[] = load("entries");
/** Undone, newest last. Any new write ends what can be put back. */
let undone: UndoEntry[] = load("undone");
/** Asked for, and not answered yet: an app that loads itself anew when its code changes may never hear. */
let waiting: UndoEntry | null = load("waiting")[0] ?? null;

/** This page is going away: what it asked for goes on without it. */
let leaving = 0;
if (typeof window !== "undefined") window.addEventListener("beforeunload", () => (leaving = Date.now()));
/** For a request that failed: never comes back when that's only because the page is going away. */
export const unlessLeaving = () => (Date.now() - leaving < 3000 ? new Promise<never>(() => {}) : Promise.resolve());

function load(which: "entries" | "undone" | "waiting"): UndoEntry[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    // A restarted Vite server no longer holds the snapshots behind these IDs.
    if (stored?.session !== runtimeConfig().undoSession) return [];
    const v: Partial<UndoEntry>[] = Array.isArray(stored) ? (which === "entries" ? stored : []) : stored[which];
    if (!Array.isArray(v)) return [];
    // Entries from before endpoints were kept came from canvas edits.
    const edit = runtimeConfig().editEndpoint ?? "";
    return v
      .filter((e) => typeof e?.applyId === "string" && typeof e.what === "string")
      .map((e) => ({ applyId: e.applyId!, what: e.what!, endpoint: e.endpoint ?? edit }));
  } catch {
    return [];
  }
}

function keep() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ session: runtimeConfig().undoSession, entries, undone, waiting: waiting ? [waiting] : [] }));
  } catch {
    // Blocked storage: the list lasts until the page reloads.
  }
}

function changed(next: UndoEntry[]) {
  entries = next.slice(-MAX);
  keep();
  listeners.forEach((fn) => fn());
}

/** A write that can be undone. */
export function rememberWrite(entry: UndoEntry) {
  if (!entry.applyId || !entry.endpoint) return;
  undone = [];
  changed([...entries.filter((e) => e.applyId !== entry.applyId), entry]);
}

/** Right before a write, undo or redo; null once it's answered. */
export function awaitWrite(entry: UndoEntry | null) {
  waiting = entry;
  keep();
}

/** What a page before this one asked for and didn't hear of. The list is right again after it. */
export type Heard = { applyId: string; state: "applied" | "undone" };
const hear = async (): Promise<Heard | null> => {
  const entry = waiting;
  const endpoint = runtimeConfig().applyEndpoint;
  if (!entry || !endpoint) return null;
  try {
    const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "state", applyId: entry.applyId }) });
    const { state } = (await res.json()) as { state?: string };
    if (waiting === entry) waiting = null;
    if (state !== "applied" && state !== "undone") return keep(), null;
    const others = entries.filter((e) => e.applyId !== entry.applyId);
    undone = undone.filter((e) => e.applyId !== entry.applyId);
    if (state === "undone") undone.push(entry);
    changed(state === "applied" ? [...others, entry] : others);
    return { applyId: entry.applyId, state };
  } catch {
    return null;
  }
};
let heard: Promise<Heard | null> | undefined;
/** Once for each page. */
export const catchUp = () => (heard ??= hear());

/** Undone (or gone) some other way, such as its own Undo button. */
export function forgetWrite(applyId: string) {
  if (entries.some((e) => e.applyId === applyId)) changed(entries.filter((e) => e.applyId !== applyId));
}

export const isRemembered = (applyId: string) => entries.some((e) => e.applyId === applyId);

export const lastWrite = (): UndoEntry | undefined => entries[entries.length - 1];

export function onWritesChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-reads the list, for tests and for another tab's changes. */
export function reloadWrites() {
  entries = load("entries");
  undone = load("undone");
  waiting = load("waiting")[0] ?? null;
  heard = undefined;
  listeners.forEach((fn) => fn());
}

/**
 * Undoes the newest write. Null when there's nothing to undo. The entry leaves
 * the list, also when it can't be undone here and stays in the code; it's back when trying again can work.
 */
export async function undoLastWrite(): Promise<Stepped> {
  const entry = lastWrite();
  if (!entry) return null;
  forgetWrite(entry.applyId);
  const back = () => changed([...entries, entry]);
  const r = await step("undo", entry, back);
  if (r.ok && !r.response.final) {
    undone.push(entry);
    keep();
  }
  if (r.ok)
    window.dispatchEvent(
      new CustomEvent<UndoneDetail>(UNDONE_EVENT, { detail: { applyId: entry.applyId, response: r.response } }),
    );
  return r;
}

/** Puts back what was undone last. Null when there's nothing to put back. */
export async function redoLastWrite(): Promise<Stepped> {
  const entry = undone.pop();
  if (!entry) return null;
  const r = await step("redo", entry, () => undone.push(entry));
  if (r.ok) {
    changed([...entries, entry]);
    window.dispatchEvent(
      new CustomEvent<UndoneDetail>(REDONE_EVENT, { detail: { applyId: entry.applyId, response: r.response } }),
    );
  }
  return r;
}

type Stepped =
  | { ok: true; entry: UndoEntry; response: Record<string, unknown> }
  | { ok: false; entry: UndoEntry; error: string }
  | null;
/** `back` keeps the entry for another try. */
async function step(action: "undo" | "redo", entry: UndoEntry, back: () => void): Promise<NonNullable<Stepped>> {
  awaitWrite(entry);
  try {
    const res = await fetch(entry.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, applyId: entry.applyId }),
    });
    const response = ((await res.json().catch(() => null)) as Record<string, unknown> | null) ?? {
      ok: false,
      error: `The dev server answered ${res.status}.`,
    };
    awaitWrite(null);
    if (!response.ok && response.again) back();
    if (!response.ok) return { ok: false, entry, error: String(response.error ?? `Couldn't ${action} it.`) };
    window.dispatchEvent(new Event("pe:written"));
    return { ok: true, entry, response };
  } catch {
    await unlessLeaving();
    awaitWrite(null);
    back();
    return { ok: false, entry, error: "Couldn't reach the dev server." };
  }
}

/** While the page redraws after an edit: whoever made it finds the selection again. */
export const redraw = { busy: 0 };
