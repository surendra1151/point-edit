import { useEffect, useRef, useState } from "react";
import { CARD_W, THUMB_H } from "../inspect/board";
import { INERT } from "./inert";
import { drawSnapshot, type SnapshotResult } from "../inspect/snapshot";

/** A picture of an element of the page, as a card shows it. */
export function Thumbnail({ el, version, background }: { el: Element; version: number; background: string }) {
  const host = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<SnapshotResult>("ok");

  // Only cards on screen draw their copy.
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "200px" });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const node = host.current;
    if (node && visible) setResult(drawSnapshot(node, el, CARD_W - 16, THUMB_H - 16));
  }, [el, visible, version]);

  return (
    <div className="flex items-center justify-center overflow-hidden" style={{ background, height: THUMB_H }}>
      <div ref={host} aria-hidden="true" {...INERT} />
      {result !== "ok" && (
        <span className="text-[11px] text-slate-500">
          {result === "hidden" ? "Not visible right now" : "Too large to preview"}
        </span>
      )}
    </div>
  );
}
