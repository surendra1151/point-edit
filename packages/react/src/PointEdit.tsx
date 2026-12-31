import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MousePointerClick } from "lucide-react";
import { later } from "./overlay/later";
import css from "./styles.css?inline";
import { DEV_SESSION_ENDPOINT } from "@point-edit/core";
import { POINT_EDIT, configure, onDevServer, runtimeConfig, setAccessToken } from "./config";
import { reopensForEdit, rememberOpen } from "./overlay/editing";
import { isTyping, onKeyDown } from "./inspect/events";
import { shieldEvents } from "./inspect/shield";
import { save } from "./inspect/storage";
import { inPreviewFrame } from "./inspect/page";

// The overlay is its own chunk: visitors who never open Dev Mode download none of it.
const PointEditOverlay = later(() => import("./overlay/PointEditOverlay"));

export type PointEditProps = {
  /** Repository for "View on GitHub". Defaults to the Vite plugin's `repoUrl`. */
  repoUrl?: string;
  /** Branch for GitHub links. Defaults to the Vite plugin's `branch`, then "main". */
  branch?: string;
  /**
   * AI endpoint for production builds (in dev the Vite plugin provides one).
   * Point it at a function built with createPointEditHandler from @point-edit/server.
   */
  aiEndpoint?: string;
  /** Render the floating "Dev Mode" pill. Shift+D works either way. Default: true. */
  showLauncher?: boolean;
  /**
   * Default: on with the Vite dev server, off in a production build. `false` turns
   * it off. To ship it in a build on purpose (a staging site, say), set `production: true`
   * in the Vite plugin, which otherwise leaves Dev Mode out of the build.
   */
  enabled?: boolean;
};

const PROPERTIES_STYLE_ID = "point-edit-properties";
const COMMAND_EVENT = "point-edit:command";
const URL_PARAM = "pointedit";

/** Takes down what the Vite plugin's page script put over the app until Dev Mode was drawn. */
const ready = () => window.dispatchEvent(new Event("pe:ready"));

type Command = "open" | "close" | "toggle";

const send = (command: Command) => window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: command }));

/** Dev Mode's own address: `?pointedit` on any page opens it, and the same page without it is just the app. */
const openedByUrl = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has(URL_PARAM);

/** Keeps the address in step with whether Dev Mode is open, so a reload or a shared link shows the same. */
function markAddress(open: boolean) {
  const url = new URL(window.location.href);
  if (url.searchParams.has(URL_PARAM) === open) return;
  // Not with searchParams: that would rewrite the app's own ones.
  const rest = url.search.slice(1).split("&").filter((p) => p && p.split("=")[0] !== URL_PARAM);
  url.search = (open ? [...rest, URL_PARAM] : rest).join("&");
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Tailwind v4 relies on @property, which browsers ignore inside shadow roots.
 * Registering those rules on the document is global and harmless.
 */
function registerProperties(cssText: string) {
  if (document.getElementById(PROPERTIES_STYLE_ID)) return;
  const rules = cssText.match(/@property[^{]+\{[^}]*\}/g);
  if (!rules) return;
  const style = document.createElement("style");
  style.id = PROPERTIES_STYLE_ID;
  style.textContent = rules.join("\n");
  document.head.appendChild(style);
}

/**
 * Mounts a shadow root at the end of <body>. The overlay renders inside it, so
 * the host app's CSS can't restyle it and its CSS can't leak into the app.
 */
function useShadowMount(enabled: boolean): HTMLElement | null {
  const [mount, setMount] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const host = document.createElement("div");
    host.setAttribute(POINT_EDIT.overlayAttr, "");
    const shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = css;
    shadow.appendChild(style);
    registerProperties(css);

    const root = document.createElement("div");
    root.className = "pe-root";
    shadow.appendChild(root);

    document.body.appendChild(host);
    const unshield = shieldEvents(host, shadow);
    setMount(root);
    return () => {
      unshield();
      host.remove();
      setMount(null);
    };
  }, [enabled]);

  return mount;
}

/**
 * Dev Mode renders inside the app's own React root, where an error nothing
 * catches unmounts the whole app. So it stops here: Dev Mode closes, the app
 * stays, and a note says what happened.
 */
class Boundary extends Component<{ onDismiss: () => void; children: ReactNode }, { error: string | null }> {
  state = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  componentDidCatch() {
    ready();
  }
  render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <div
        role="alert"
        className="fixed bottom-4 left-4 max-w-sm rounded-lg border border-white/40 bg-neutral-950 px-3 py-2 text-xs text-white/80 shadow-lg"
        style={{ zIndex: POINT_EDIT.zIndex }}
      >
        <p className="font-semibold text-white">Dev Mode hit a problem and closed. Your app isn't affected.</p>
        <p className="mt-1 break-words font-mono text-[11px] text-white/60">{error}</p>
        <button
          type="button"
          onClick={() => {
            this.props.onDismiss();
            this.setState({ error: null });
          }}
          className="mt-2 rounded border border-white/20 px-2 py-0.5 hover:bg-white/10"
        >
          Dismiss
        </button>
      </div>
    );
  }
}

/**
 * On the dev server, Dev Mode shows only when the server lets this browser in:
 * on the same computer, or (with the plugin's `network` option) holding its
 * access token. In a build you've turned it on for, it's open.
 */
function useAccess(enabled: boolean): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    if (!onDevServer()) return setAllowed(true);
    let live = true;
    fetch(DEV_SESSION_ENDPOINT, { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<{ ok: boolean; token: string }>) : null))
      .then((session) => {
        if (!live) return;
        if (session?.ok) {
          setAccessToken(session.token);
          setAllowed(true);
        } else {
          ready();
          console.info(
            "Point-and-Edit works only on the computer running the dev server. For others, set network: true in its Vite plugin options and open the link it prints.",
          );
        }
      })
      .catch(ready);
    return () => {
      live = false;
    };
  }, [enabled]);
  return enabled && allowed;
}

/**
 * Point-and-Edit Dev Mode. Add once near the root of your app:
 *
 * ```tsx
 * <PointEdit />
 * ```
 *
 * Pair with `@point-edit/vite-plugin` so elements carry their source location.
 */
export function PointEdit({ repoUrl, branch, aiEndpoint, showLauncher = true, enabled: wanted }: PointEditProps) {
  // The Vite plugin says whether Dev Mode is on here (dev server, `production`, the team).
  // In Dev Mode's own frame, the one around it does the work.
  const enabled = useAccess(!inPreviewFrame() && (wanted ?? runtimeConfig().enabled ?? onDevServer()));
  const [active, setActive] = useState(() => openedByUrl() || reopensForEdit());
  useEffect(() => {
    // The frame shares what the tab remembers.
    if (inPreviewFrame()) return;
    rememberOpen(active);
    if (!enabled) return;
    markAddress(active);
    if (!active) return;
    // A router that goes to another page leaves it out.
    const timer = window.setInterval(() => markAddress(true), 500);
    return () => window.clearInterval(timer);
  }, [active, enabled]);
  const mount = useShadowMount(enabled);
  const toggle = useCallback(() => setActive((v) => !v), []);

  useEffect(() => {
    configure({ repoUrl, branch, aiEndpoint });
  }, [repoUrl, branch, aiEndpoint]);

  // Programmatic control: PointEdit.open(), .close(), .toggle().
  useEffect(() => {
    if (!enabled) return;
    const onCommand = (e: Event) => {
      const command = (e as CustomEvent<Command>).detail;
      setActive((v) => (command === "toggle" ? !v : command === "open"));
    };
    window.addEventListener(COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMMAND_EVENT, onCommand);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "D" || e.key === "d") {
        e.preventDefault();
        toggle();
      }
    };
    return onKeyDown(onKey);
  }, [enabled, toggle]);

  if (!enabled || !mount) return null;

  return createPortal(
    <Boundary
      onDismiss={() => {
        // Back to the canvas's first view, in case the one it was on is what failed.
        save("pe:board", "");
        setActive(false);
      }}
    >
      {!active && showLauncher && (
        <button
          type="button"
          onClick={toggle}
          title="Dev Mode (Shift+D): inspect any element"
          aria-label="Open Dev Mode"
          className="fixed bottom-4 left-4 inline-flex items-center gap-1.5 rounded-full border border-white/40 bg-black/70 px-3 py-1.5 text-xs font-semibold text-white opacity-70 shadow-lg backdrop-blur transition hover:opacity-100 focus-visible:opacity-100"
          style={{ zIndex: POINT_EDIT.zIndex }}
        >
          <MousePointerClick size={14} /> Dev Mode
        </button>
      )}
      {active && (
        <PointEditOverlay onExit={() => setActive(false)} />
      )}
    </Boundary>,
    mount,
  );
}

/** Open, close or toggle Dev Mode from your own UI, e.g. a debug menu. */
PointEdit.open = () => send("open");
PointEdit.close = () => send("close");
PointEdit.toggle = () => send("toggle");

export default PointEdit;
