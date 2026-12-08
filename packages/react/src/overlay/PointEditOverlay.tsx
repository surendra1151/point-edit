import { useCallback, useEffect, useMemo, useState } from "react";
import { POINT_EDIT } from "../config";
import { childTarget, instancesOf, isOverlayNode, parentTarget, sourceOf } from "../inspect/componentInfo";
import { isTyping } from "../inspect/events";
import { describe } from "./describe";
import Highlighter from "./Highlighter";
import Panel from "./Panel";
import Toolbar from "./Toolbar";

type Props = { onExit: () => void };

const ACTIVE_ATTR = "data-pe-active";

// While Dev Mode is on, the host page shows a crosshair. The overlay lives in a
// shadow root behind the [data-pe-overlay] host, so it keeps its own cursors.
const PAGE_STYLE = `html[${ACTIVE_ATTR}] body *:not([${POINT_EDIT.overlayAttr}]) { cursor: crosshair !important; }`;

/**
 * Phase 0: hover to outline any element, click to inspect its component,
 * source location, classes, contrast and props. While active, page clicks are
 * captured so links, buttons and 3D controls don't fire.
 *
 * Rendered inside the shadow root set up by <PointEdit>.
 */
export default function PointEditOverlay({ onExit }: Props) {
  const [hovered, setHovered] = useState<Element | null>(null);
  const [selected, setSelected] = useState<Element | null>(null);
  const [showInstances, setShowInstances] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const select = useCallback((el: Element | null) => {
    setSelected(el);
    setShowInstances(false);
    if (el) setAnnouncement(`Selected ${describe(el)}`);
  }, []);

  // Pointer capture. Events from inside the shadow root are retargeted to the
  // shadow host, which carries [data-pe-overlay], so isOverlayNode() skips them.
  useEffect(() => {
    document.documentElement.setAttribute(ACTIVE_ATTR, "");
    const style = document.createElement("style");
    style.textContent = PAGE_STYLE;
    document.head.appendChild(style);

    let frame = 0;
    let pending: EventTarget | null = null;
    const onMove = (e: PointerEvent) => {
      pending = e.target;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const target = pending instanceof Element && !isOverlayNode(pending) ? pending : null;
        setHovered((prev) => (prev === target ? prev : target));
      });
    };

    // Swallow page interactions so a click selects instead of navigating or dragging a 3D scene.
    const block = (e: Event) => {
      if (isOverlayNode(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onClick = (e: MouseEvent) => {
      if (isOverlayNode(e.target)) return;
      block(e);
      if (e.target instanceof Element) select(e.target);
    };
    const onLeave = () => setHovered(null);

    const blocked = ["pointerdown", "pointerup", "mousedown", "mouseup"] as const;
    window.addEventListener("pointermove", onMove, { capture: true, passive: true });
    blocked.forEach((type) => window.addEventListener(type, block, { capture: true }));
    window.addEventListener("click", onClick, { capture: true });
    document.documentElement.addEventListener("pointerleave", onLeave);

    return () => {
      cancelAnimationFrame(frame);
      document.documentElement.removeAttribute(ACTIVE_ATTR);
      style.remove();
      window.removeEventListener("pointermove", onMove, { capture: true });
      blocked.forEach((type) => window.removeEventListener(type, block, { capture: true }));
      window.removeEventListener("click", onClick, { capture: true });
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [select]);

  // Keyboard: Esc deselects, ↑/↓ walk the tree. (Shift+D is handled by <PointEdit>.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || !selected) return;
      if (e.key === "Escape") {
        e.preventDefault();
        select(null);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const parent = parentTarget(selected);
        if (parent) select(parent);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const child = childTarget(selected);
        if (child) select(child);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selected, select]);

  // Drop a selection whose element was unmounted (route change, conditional render).
  useEffect(() => {
    if (!selected) return;
    const timer = window.setInterval(() => {
      if (!selected.isConnected) select(null);
    }, 500);
    return () => window.clearInterval(timer);
  }, [selected, select]);

  const hoveredList = useMemo(() => (hovered && hovered !== selected ? [hovered] : []), [hovered, selected]);
  const selectedList = useMemo(() => (selected ? [selected] : []), [selected]);
  const instanceList = useMemo(() => {
    const source = selected ? sourceOf(selected) : null;
    if (!showInstances || !source) return [];
    return instancesOf(source.id).filter((el) => el !== selected);
  }, [selected, showInstances]);

  return (
    <>
      <Highlighter elements={instanceList} variant="instance" />
      <Highlighter elements={hoveredList} variant="hover" label={hovered ? describe(hovered) : undefined} />
      <Highlighter elements={selectedList} variant="selected" label={selected ? describe(selected) : undefined} />

      {selected && (
        <Panel
          key={selected.getAttribute(POINT_EDIT.attr) ?? selected.tagName}
          selected={selected}
          showInstances={showInstances}
          onToggleInstances={() => setShowInstances((v) => !v)}
          onSelect={select}
          onClose={() => select(null)}
        />
      )}

      <Toolbar hasSelection={selected !== null} onExit={onExit} />

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
