import { Component, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Draft } from "@point-edit/core";
import { pageSheet } from "../../inspect/snapshot";

/**
 * A draft rendered for real: the dev server serves its code from a
 * git-ignored preview file, and it mounts here in its own shadow root with
 * the page's CSS (plus CSS for any Tailwind classes the page doesn't use
 * yet), laid out at a page-like width and scaled down to the card.
 */

const FRAME_W = 720;
const PREVIEW_CSS = `:host { display: block; } [data-frame] { width: ${FRAME_W}px; padding: 24px; box-sizing: border-box; }`;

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

type Props = { draft: Draft; revision: number; width: number; maxHeight: number; background: string };

export default function DraftPreview({ draft, revision, width, maxHeight, background }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const root = useRef<{ react: Root; frame: HTMLElement } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(120);
  const scale = width / FRAME_W;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const frame = document.createElement("div");
    frame.setAttribute("data-frame", "");
    shadow.replaceChildren(frame);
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
    shadow.adoptedStyleSheets = [pageSheet(), extra, own];
  }, [draft.css]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    import(/* @vite-ignore */ `${draft.previewUrl}?t=${revision}`)
      .then((mod: { default?: ComponentType }) => {
        if (cancelled || !root.current) return;
        const Draft = mod.default;
        if (!Draft) {
          setError("The draft has no default export.");
          return;
        }
        root.current.react.render(
          <Boundary key={revision} onError={setError}>
            <Draft />
          </Boundary>,
        );
      })
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [draft.previewUrl, revision]);

  return (
    <div
      className="relative overflow-hidden"
      style={{ background, width, height: Math.min(maxHeight, Math.max(60, height * scale)) }}
    >
      <div style={{ width: FRAME_W, transform: `scale(${scale})`, transformOrigin: "top left" }}>
        <div ref={host} data-draft-preview={draft.id} />
      </div>
      {error && (
        <p role="alert" className="absolute inset-0 overflow-auto bg-red-950/90 p-2 font-mono text-[10px] text-red-100">
          Couldn't render: {error}
        </p>
      )}
    </div>
  );
}
