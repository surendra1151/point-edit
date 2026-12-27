import { useEffect, useReducer, useRef, useState } from "react";
import { POINT_EDIT } from "../config";
import { isOverlayNode } from "../inspect/componentInfo";
import { drawnBy, ownText } from "../inspect/notes";
import { textLimitOf } from "../patch/applyToCode";
import { TextEdit, wordsAt, type Words } from "./compose/EditLayer";

/** Where the page was double-clicked. */
export type TextSpot = { el: Element; x: number; y: number };

type Props = {
  spot: TextSpot;
  /** Reads the page with kept text changes to this element taken off, so it's what the code says. */
  asWritten: (peId: string, read: () => string) => string;
  onRefuse: (why: string, el: Element) => void;
  /** Null when nothing changed. */
  onDone: (el: Element, text: string | null) => void;
};

/** How far from the letters still counts as on them. */
const SLOP = 4;

/** Typing over words on the live page. Opens only where the words are written in the code, else says where they come from. */
export default function LiveText({ spot, asWritten, onRefuse, onDone }: Props) {
  const [words, setWords] = useState<Words | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // Rendered anew for each double-click, so this runs once.
  useEffect(() => {
    const { el, x, y } = spot;
    const found = wordsAt(el, x, y, (r) => r);
    const node = found?.node;
    const range = document.createRange();
    if (node) range.selectNodeContents(node);
    const on = [...(node ? range.getClientRects() : [])].some((r) => x >= r.left - SLOP && x <= r.right + SLOP && y >= r.top - SLOP && y <= r.bottom + SLOP);
    if (!found || !node || !on) return onDone(el, null);
    const peId = found.el.getAttribute(POINT_EDIT.attr) ?? "";
    let live = true;
    // A library puts a button's words in pieces of its own; the code has them in the button.
    void textLimitOf(drawnBy(found.el) ? found.el : found.look, asWritten(peId, () => node.data)).then((why) => {
      if (!live) return;
      // A text change goes to the first piece of text in an element.
      const issue = why ?? (ownText(found.el) === node ? null : "This text is one of several pieces here — edit it in code / send to editor");
      if (issue) onRefuse(issue, found.el);
      else setWords(found);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!words) return;
    // Presses on the page are held back while Dev Mode is open, so they don't take the focus by themselves.
    const away = (e: Event) => {
      if (!isOverlayNode(e.target)) box.current?.querySelector("textarea")?.blur();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", redraw, true);
    window.addEventListener("resize", redraw);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", redraw, true);
      window.removeEventListener("resize", redraw);
    };
  }, [words]);

  if (!words) return null;
  return (
    <div ref={box} className="pointer-events-none fixed inset-0 [&>textarea]:pointer-events-auto" style={{ zIndex: POINT_EDIT.zIndex + 1 }}>
      <TextEdit words={words} place={(r) => r} scale={1} background="#fff" onDone={(text) => onDone(words.el, text)} />
    </div>
  );
}
