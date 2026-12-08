import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MousePointerClick } from "lucide-react";
import css from "./styles.css?inline";
import { POINT_EDIT, configure } from "./config";
import { isTyping } from "./inspect/events";

// The overlay is its own chunk: visitors who never open Dev Mode download none of it.
const PointEditOverlay = lazy(() => import("./overlay/PointEditOverlay"));

export type PointEditProps = {
  /** Repository for "View on GitHub". Defaults to the Vite plugin's `repoUrl`. */
  repoUrl?: string;
  /** Branch for GitHub links. Defaults to the Vite plugin's `branch`, then "main". */
  branch?: string;
  /** Render the floating "Dev Mode" pill. Shift+D works either way. Default: true. */
  showLauncher?: boolean;
  /** Turn the whole thing off, e.g. `enabled={import.meta.env.DEV}`. Default: true. */
  enabled?: boolean;
};

const PROPERTIES_STYLE_ID = "point-edit-properties";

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
    setMount(root);
    return () => {
      host.remove();
      setMount(null);
    };
  }, [enabled]);

  return mount;
}

/**
 * Point-and-Edit Dev Mode. Add once near the root of your app:
 *
 * ```tsx
 * <PointEdit enabled={import.meta.env.DEV} />
 * ```
 *
 * Pair with `@point-edit/vite-plugin` so elements carry their source location.
 */
export function PointEdit({ repoUrl, branch, showLauncher = true, enabled = true }: PointEditProps) {
  const [active, setActive] = useState(false);
  const mount = useShadowMount(enabled);
  const toggle = useCallback(() => setActive((v) => !v), []);

  useEffect(() => {
    configure({ repoUrl, branch });
  }, [repoUrl, branch]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "D" || e.key === "d") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, toggle]);

  if (!enabled || !mount) return null;

  return createPortal(
    <>
      {!active && showLauncher && (
        <button
          type="button"
          onClick={toggle}
          title="Dev Mode (Shift+D): inspect any element"
          aria-label="Open Dev Mode"
          className="fixed bottom-4 left-4 inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-black/70 px-3 py-1.5 text-xs font-semibold text-amber-300 opacity-70 shadow-lg backdrop-blur transition hover:opacity-100 focus-visible:opacity-100"
          style={{ zIndex: POINT_EDIT.zIndex }}
        >
          <MousePointerClick size={14} /> Dev Mode
        </button>
      )}
      {active && (
        <Suspense fallback={null}>
          <PointEditOverlay onExit={() => setActive(false)} />
        </Suspense>
      )}
    </>,
    mount,
  );
}

export default PointEdit;
