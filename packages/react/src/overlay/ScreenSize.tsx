import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Monitor, Smartphone, Tablet } from "lucide-react";
import { POINT_EDIT } from "../config";
import { breakpointsOf } from "../inspect/breakpoints";
import { FRAME_ATTR, listenToPage, lookAtPage, pageDocument } from "../inspect/page";
import { scopes } from "../inspect/componentInfo";
import { markNow } from "../inspect/notes";
import { INERT } from "./inert";

/**
 * The page as a phone or tablet shows it. The app loads once more in a frame
 * of that width, out of sight, so its own size rules decide the layout, in
 * its styles and its code. The canvas then draws and measures that page.
 */

/** Null is the window as it is. */
export type ScreenWidth = number | null;

const KEY = "pe:screen";
export const PHONE = 390;
export const TABLET = 820;
const NARROWEST = 240;
const WIDEST = 3840;
/** Long enough for a big app on a cold dev server. */
const PATIENCE_MS = 25_000;
const STILL_MS = 400;
const SETTLED_MS = 6000;
const TOO_LONG = "The app didn't load at that size, so the window's own size is shown.";

const heightFor = (width: number) => (width < 600 ? 844 : width < 1024 ? 1180 : 900);

/** Kept for this tab: the dev server may load the app anew at any time. */
function saved(): ScreenWidth {
  try {
    const n = Number(sessionStorage.getItem(KEY));
    return n >= NARROWEST && n <= WIDEST ? n : null;
  } catch {
    return null;
  }
}
function keep(width: ScreenWidth) {
  try {
    if (width) sessionStorage.setItem(KEY, String(width));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Only until the next reload, then.
  }
}

/** The page's address without the part that opens Dev Mode. */
function address(): string {
  const url = new URL(location.href);
  url.search = url.search.replace(/([?&])pointedit(?:=[^&]*)?(&|$)/, (_, before: string, after: string) => (after ? before : ""));
  return url.href;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const size = (page: Document) => page.body?.getElementsByTagName("*").length ?? 0;

/** Until the app has drawn itself and stays as it is for a moment. False when it never does. */
async function drawn(page: Document, still: () => boolean): Promise<boolean> {
  const from = Date.now();
  let count = 0;
  let since = Date.now();
  while (still() && Date.now() - from < PATIENCE_MS) {
    const now = size(page);
    if (now !== count) [count, since] = [now, Date.now()];
    const tagged = () => page.querySelector(`[${POINT_EDIT.attr}]`);
    // An app of only a library's parts gets its marks from here. The page shown now keeps its own.
    if (!tagged()) markNow([...scopes(), page]);
    // One that never stops drawing is ready after a while too, and so is one with nothing of the app's own on it.
    const long = Date.now() - from > SETTLED_MS;
    const there = tagged() ?? (long && page.body?.innerText.trim());
    if (there && (long || Date.now() - since > STILL_MS)) return true;
    await wait(60);
  }
  return false;
}

/** Once down and back up: pictures and sections that wait to be scrolled to are there then. Nobody can scroll it here. */
async function scrollThrough(page: Document, still: () => boolean) {
  const win = page.defaultView;
  const step = win?.innerHeight ?? 0;
  for (let y = step; step && still() && y < Math.min(page.documentElement.scrollHeight, step * 25); y += step) {
    win!.scrollTo({ top: y, behavior: "instant" });
    await wait(30);
  }
  win?.scrollTo({ top: 0, behavior: "instant" });
}

const pathOf = (url: string) => {
  const { pathname, hash } = new URL(url);
  return pathname + (hash.startsWith("#/") ? hash : "");
};

/** The page looked at now; draws again when it's another one. */
export const usePageDocument = () => useSyncExternalStore(listenToPage, pageDocument);

export function useScreenSize(say: (message: string) => void) {
  const [width, setWidth] = useState<ScreenWidth>(saved);
  const [ready, setReady] = useState(false);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const pick = useCallback((next: ScreenWidth) => {
    keep(next);
    setWidth(next);
    if (next === null) setReady(false);
  }, []);
  const failed = useCallback(
    (why: string) => {
      say(why);
      pick(null);
    },
    [pick, say],
  );
  return { width, ready, setReady, frame, pick, failed, say, loading: width !== null && !ready };
}
type Screen = ReturnType<typeof useScreenSize>;

/** The frame itself, behind everything. */
export function PageFrame({ screen }: { screen: Screen }) {
  const { width, frame, setReady, failed, say } = screen;
  const [src] = useState(address);
  useEffect(() => {
    const el = frame.current!;
    let run = 0;
    let shown = false;
    const load = async () => {
      const page = el.contentDocument;
      if (page?.URL === "about:blank") return;
      const mine = ++run;
      const still = () => run === mine;
      // Locked: even listening to its window would throw.
      if (!page && shown) return failed("The app went to another site at that size, so the window's own size is shown.");
      if (!page) return failed("This app can't be shown at another size: it doesn't allow being opened in a frame (its X-Frame-Options or Content-Security-Policy header). The window's own size is shown.");
      // The page inside is about to go: until the next one is drawn, the window's own is looked at.
      page.defaultView?.addEventListener("pagehide", () => {
        run++;
        lookAtPage(null);
        setReady(false);
      });
      const ok = await drawn(page, still);
      if (!still()) return;
      if (!ok) return failed(TOO_LONG);
      const hidden = page.createElement("style");
      hidden.setAttribute(POINT_EDIT.styleAttr, "");
      // Phones and tablets lay their scrollbars over the page.
      hidden.textContent = "html{scrollbar-width:none!important}";
      page.head.append(hidden);
      await scrollThrough(page, still);
      if (!still()) return;
      lookAtPage(el);
      setReady(true);
      const [here, there] = [pathOf(location.href), pathOf(page.URL)];
      if (!shown && here !== there) say(`At this size your app opened ${there} instead of ${here}. It loads afresh here, so what it only keeps in memory, such as being signed in, isn't there.`);
      shown = true;
    };
    const onLoad = () => void load();
    el.addEventListener("load", onLoad);
    // One that never answers.
    const late = window.setTimeout(() => !run && failed(TOO_LONG), PATIENCE_MS);
    return () => {
      run++;
      window.clearTimeout(late);
      el.removeEventListener("load", onLoad);
      lookAtPage(null);
    };
    // The frame stays while its width changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <iframe
      ref={frame}
      {...{ [FRAME_ATTR]: "" }}
      {...INERT}
      title="The page at another size"
      aria-hidden="true"
      tabIndex={-1}
      src={src}
      // It may not take the window somewhere else, nor ask or open anything.
      allow="autoplay 'none'; camera 'none'; microphone 'none'; geolocation 'none'"
      sandbox="allow-scripts allow-same-origin allow-forms"
      className="pointer-events-none absolute left-0 top-0 border-0 opacity-0"
      style={{ width: width!, height: heightFor(width!), maxWidth: "none", zIndex: -1 }}
    />
  );
}

const SIZES = [
  { name: "Desktop", width: null, Icon: Monitor, about: "as wide as your window" },
  { name: "Tablet", width: TABLET, Icon: Tablet, about: `${TABLET} px wide` },
  { name: "Phone", width: PHONE, Icon: Smartphone, about: `${PHONE} px wide` },
] as const;

/** The switch in the toolbar: a device, any width, or one of the app's own layouts. */
export function SizeSwitch({ screen }: { screen: Screen }) {
  const { width, pick, loading, ready } = screen;
  const [typed, setTyped] = useState<string | null>(null);
  const [points, setPoints] = useState<number[]>([]);
  useEffect(() => {
    if (ready) setPoints(breakpointsOf(pageDocument()));
  }, [ready, width]);
  const done = () => {
    const n = Math.round(Number(typed));
    setTyped(null);
    if (typed?.trim() && Number.isFinite(n)) pick(Math.min(WIDEST, Math.max(NARROWEST, n)));
  };
  // Each stretch of widths where the app's layout stays the same.
  const layouts = [0, ...points].map((from, i) => ({ from, to: points[i] === undefined ? Infinity : points[i] - 1 }));
  const now = layouts.findIndex((l) => width !== null && width >= l.from && width <= l.to);
  const widthIn = (l: (typeof layouts)[number]) => [PHONE, TABLET, 1280].find((w) => w >= l.from && w <= l.to) ?? (l.from || l.to);
  return (
    <div role="group" aria-label="Screen size" aria-busy={loading} className="flex items-center rounded-md bg-white/5">
      {SIZES.map(({ name, width: w, Icon, about }) => (
        <button
          key={name}
          type="button"
          aria-pressed={width === w}
          aria-label={name}
          title={`${name}: ${about}`}
          onClick={() => pick(w)}
          className={`rounded p-1.5 ${width === w ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"}`}
        >
          <Icon size={13} />
        </button>
      ))}
      {width !== null && (
        <>
          <input
            aria-label="Width in pixels"
            inputMode="numeric"
            value={typed ?? String(width)}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={done}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setTyped(null);
            }}
            className="ml-1 w-11 rounded border border-white/15 bg-neutral-900 px-1 py-0.5 text-center font-mono text-[11px] text-white"
          />
          {points.length > 0 && (
            <select
              aria-label="Your app's layouts"
              title="The widths where your app's own styles change"
              value={now}
              onChange={(e) => pick(widthIn(layouts[Number(e.target.value)]))}
              className="mx-1 max-w-28 rounded border border-white/15 bg-neutral-900 px-1 py-0.5 text-[11px] text-white"
            >
              {layouts.map((l, i) => (
                <option key={l.from} value={i}>
                  {!l.from ? `Up to ${l.to} px` : l.to === Infinity ? `From ${l.from} px` : `${l.from} to ${l.to} px`}
                </option>
              ))}
            </select>
          )}
        </>
      )}
    </div>
  );
}
