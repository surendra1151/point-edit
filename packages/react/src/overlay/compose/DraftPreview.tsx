import { Component, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Draft } from "@point-edit/core";
import { draftRoots } from "../../inspect/componentInfo";
import { withPageContext } from "../../inspect/providers";
import { matchTextSize, pageSheet, pinText, surroundings } from "../../inspect/snapshot";

/**
 * A draft rendered for real: the dev server serves its file from
 * `.point-edit/drafts/`, and it mounts here in its own shadow root with
 * the page's CSS (plus CSS for any Tailwind classes the page doesn't use
 * yet), laid out at a page-like width and scaled down to the card.
 */

export const FRAME_W = 720;
const PREVIEW_CSS = `:host { all: initial; display: block; } [data-frame] { width: ${FRAME_W}px; padding: 24px; box-sizing: border-box; }`;

class Boundary extends Component<{ onError: (message: string) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error instanceof Error ? error.message : String(error));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Props = {
  /** A draft, or a component of the project that can be shown on its own. */
  draft: Pick<Draft, "id" | "previewUrl" | "css"> & { element?: Draft["element"] };
  /** The export to show. */
  exported?: string;
  /** Loads the file again when it changes. Without one, it shares the copy the page has loaded. */
  revision?: number;
  width: number;
  maxHeight: number;
  background: string;
  /** Full size: you can select its parts, or use it and scroll it. Otherwise it's a picture-like thumbnail. */
  live?: boolean;
  /** Its height at full size, as it changes. */
  onHeight?: (height: number) => void;
};

export default function DraftPreview({ draft, exported = "default", revision, width, maxHeight, background, live = false, onHeight }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const root = useRef<{ react: Root; frame: HTMLElement } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(120);
  const scale = width / FRAME_W;
  const tell = useRef(onHeight);
  tell.current = onHeight;
  useLayoutEffect(() => tell.current?.(Math.max(60, height)), [height]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const frame = document.createElement("div");
    frame.setAttribute("data-frame", "");
    // The page's own text styles, so text inherits them here as it would on the page (not the overlay's).
    pinText(frame, document.body);
    // Inside copies of <html> and <body>, so a theme set on either applies here too.
    const page = surroundings(document.body);
    page?.inner.append(frame);
    shadow.replaceChildren(page?.top ?? frame);
    const react = createRoot(frame);
    root.current = { react, frame };
    const observer = new ResizeObserver(() => setHeight(frame.offsetHeight));
    observer.observe(frame);
    return () => {
      observer.disconnect();
      root.current = null;
      // Unmount after this render pass finishes.
      queueMicrotask(() => react.unmount());
    };
  }, []);

  useEffect(() => {
    const shadow = host.current?.shadowRoot;
    if (!shadow) return;
    const own = new CSSStyleSheet();
    own.replaceSync(PREVIEW_CSS);
    const extra = new CSSStyleSheet();
    try {
      extra.replaceSync(draft.css ?? "");
    } catch {
      // Unparsable CSS just leaves classes unstyled.
    }
    const adopt = () => {
      shadow.adoptedStyleSheets = [pageSheet(), extra, own];
      if (root.current) matchTextSize(root.current.frame, document.body);
    };
    adopt();
    window.addEventListener("pe:css", adopt);
    // Many libraries write their styles into the page only while a component draws, so the draft's own come later.
    let next = 0;
    const late = new MutationObserver(() => {
      cancelAnimationFrame(next);
      next = requestAnimationFrame(adopt);
    });
    late.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      window.removeEventListener("pe:css", adopt);
      late.disconnect();
      cancelAnimationFrame(next);
    };
  }, [draft.css]);

  // At full size, its elements can be selected and changed like the page's.
  useEffect(() => {
    const shadow = host.current?.shadowRoot;
    if (!live || !shadow) return;
    draftRoots.add(shadow);
    return () => void draftRoots.delete(shadow);
  }, [live]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const url = revision === undefined ? draft.previewUrl : `${draft.previewUrl}?t=${revision}`;
    import(/* @vite-ignore */ url)
      .then((mod: Record<string, ComponentType | undefined>) => {
        if (cancelled || !root.current) return;
        const Draft = mod[exported];
        if (!Draft) {
          setError(exported === "default" ? "The draft has no default export." : `It no longer exports ${exported}.`);
          return;
        }
        // Its own styles (CSS-in-JS, an imported stylesheet) joined the page when it loaded.
        window.dispatchEvent(new Event("pe:css"));
        // A design system thumbnail goes without: given the real router, it could change the page.
        const shown = revision === undefined ? <Draft /> : withPageContext(<Draft />);
        root.current.react.render(
          <Boundary key={revision} onError={setError}>
            {shown}
          </Boundary>,
        );
      })
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [draft.previewUrl, exported, revision]);

  return (
    <div
      className={`relative ${live ? "overflow-auto" : "overflow-hidden"}`}
      style={{ background, width, height: Math.min(maxHeight, Math.max(60, height * scale)) }}
    >
      <div
        className={live ? undefined : "pointer-events-none"}
        style={{ width: FRAME_W, transform: scale === 1 ? undefined : `scale(${scale})`, transformOrigin: "top left" }}
      >
        <div ref={host} data-draft-preview={draft.id} data-draft-file={/\.point-edit\/drafts\/.+/.exec(draft.previewUrl)?.[0]} data-draft-element={draft.element} />
      </div>
      {error && (
        <p role="alert" className="absolute inset-0 overflow-auto [scrollbar-color:#ffffff40_transparent] bg-red-950/90 p-2 font-mono text-[10px] text-red-100">
          Couldn't render: {error}
        </p>
      )}
    </div>
  );
}
