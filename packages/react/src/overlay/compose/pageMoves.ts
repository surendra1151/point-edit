import type { AppPage, AppPages } from "@point-edit/core";

/**
 * Going from page to page with Dev Mode open. The page is loaded anew, as when
 * its address is typed: that works whatever router the app has. What's needed
 * on the other side is kept for the tab.
 */

/** Set right before leaving; Dev Mode opens again on a page it went to itself. */
const GOING = "pe:going";
const MADE = "pe:made";

type Going = { address: string; label: string; path?: string; left?: string };
/**
 * A change that opens another page once it's written: one made here, one at
 * another address, one deleted. `from` is where it was asked for, `what` how
 * the write is named (start and end), `says` what's told there and `undone`
 * back at `from`. `applyId` once it's written.
 */
export type Made = { path: string; from: string; address: string; name: string; what: [string, string]; says?: string; undone: string; applyId?: string };

const keep = (key: string, value: unknown) => {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be blocked: Dev Mode then has to be opened by hand on the other page.
  }
};
const kept = <T,>(key: string): T | null => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
};

/** Where the app lives: as its router says, or the folder Vite serves it from. */
export function baseOf(base: string | undefined): string {
  if (base !== "vite") return base ?? "";
  const client = document.querySelector<HTMLScriptElement>('script[src$="/@vite/client"]')?.getAttribute("src");
  return client ? client.slice(0, -"/@vite/client".length) : "";
}

export const pathFor = (address: string, { hash, base }: Pick<AppPages, "hash" | "base">) => (hash ? `${location.pathname}#${address}` : `${baseOf(base)}${address}` || "/");

/** The app's address the page is at now. */
export function addressNow({ hash, base }: Pick<AppPages, "hash" | "base">): string {
  if (hash) return location.hash.replace(/^#/, "").replace(/\?.*$/, "") || "/";
  const start = baseOf(base);
  const path = location.pathname;
  return (start && (path === start || path.startsWith(`${start}/`)) ? path.slice(start.length) : path).replace(/(.)\/$/, "$1") || "/";
}

/** `/products/:id` is where `/products/7` is. */
export const shows = (address: string, at: string) => {
  const [mine, theirs] = [address.split("/"), at.split("/")];
  return mine.length === theirs.length && mine.every((p, i) => (/^[:$]/.test(p) ? theirs[i] !== "" : p.toLowerCase() === theirs[i].toLowerCase()));
};

/** The page open now: `/products/new` is that page, also where `/products/:id` would fit. */
export const pageNow = (app: AppPages): AppPage | undefined => {
  const at = addressNow(app);
  return app.pages.find((p) => !p.params.length && shows(p.address, at)) ?? app.pages.find((p) => shows(p.address, at));
};
/** Where the page open now is once `from` is at `to`, with the same values in it. */
export function movedTo(app: AppPages, from: string, to: string, under: string[]): string | undefined {
  const now = pageNow(app);
  if (!now || (now.address !== from && !under.includes(now.address))) return;
  const at = addressNow(app).split("/");
  const values = now.address.split("/").flatMap((p, i) => (/^[:$]/.test(p) ? [at[i]] : []));
  return `${to}${now.address.slice(from.length)}`.replace(/[:$][^/]+/g, () => values.shift() ?? "");
}

export const filled = (address: string, values: Record<string, string>) => address.replace(/[:$](\w+)[^/]*/g, (_, name: string) => encodeURIComponent((values[name] ?? "").trim()));

/** Values for the parts that change, from the links on the page now. */
export function seenValues(address: string, { hash, base }: Pick<AppPages, "hash" | "base">): string[][] {
  const start = hash ? "#" : baseOf(base);
  const parts = address.split("/");
  const out = parts.flatMap((p) => (/^[:$]/.test(p) ? [new Set<string>()] : []));
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!.replace(hash ? /^[^#]*/ : /[?#].*$/, "");
    if (!href.startsWith(start) || !shows(address, href.slice(start.length))) continue;
    let i = 0;
    href.slice(start.length).split("/").forEach((p, at) => /^[:$]/.test(parts[at]) && out[i++].add(decodeURIComponent(p)));
  }
  return out.map((s) => [...s].slice(0, 20));
}

export function go(path: string, address: string, label: string) {
  keep(GOING, { address, label, path, left: location.href } satisfies Going);
  const to = new URL(path, location.href);
  // Only what's after the `#` differs: that alone loads nothing.
  if (to.hash && to.pathname === location.pathname) {
    history.pushState(null, "", `${to.pathname}${to.search || location.search}${to.hash}`);
    location.reload();
  } else location.assign(path);
}
/** Whether the page is at `path`, whatever else its address says. */
export const isAt = (path: string) => {
  const to = new URL(path, location.href);
  return to.pathname === location.pathname && to.hash === location.hash;
};
/** Still where it left from: the app loading itself anew came in between. */
export function heldUp({ path, left }: Going): string | undefined {
  const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return path && left === location.href && !isAt(path) && nav?.type === "reload" ? path : undefined;
}
/** Whether Dev Mode went here itself. */
export const isGoing = () => kept<Going>(GOING) !== null;
export const arrived = () => kept<Going>(GOING);
/** Told where it is now. Not when it has set off again since. */
export const settled = ({ address, label }: Going) => {
  const now = arrived();
  if (now?.address === address && now.label === label) keep(GOING, null);
};

const all = () => kept<Made[]>(MADE) ?? [];
/** Before the write: some apps load the page anew as soon as their routes change. */
export const making = (made: Made) => keep(MADE, [...all().filter((m) => m.applyId), made].slice(-10));
export const notMade = () => keep(MADE, all().filter((m) => m.applyId));
/** The change just written that opens another page, to open now. */
export function made(write: { applyId: string; what: string } | undefined): Made | undefined {
  const list = all();
  const last = list.find((m) => !m.applyId);
  // The newest write may be an older one, when this one didn't happen.
  if (!last || !write?.what.startsWith(last.what[0]) || !write.what.endsWith(last.what[1])) return undefined;
  last.applyId = write.applyId;
  keep(MADE, list);
  return last;
}
/** Off to where it leads. */
export const follow = (m: Made) => go(m.path, m.says ? "" : m.address, m.says ?? m.name);
export const madeBy = (applyId: string) => all().find((m) => m.applyId === applyId);
