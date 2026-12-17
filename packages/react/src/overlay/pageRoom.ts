import { useEffect } from "react";

/** Narrower than this, a page laid out for the full window breaks, so the panel overlaps instead. */
export const MIN_PAGE = 640;

/**
 * Narrows the live page by `px` on the right, so a side panel sits beside it instead of on top.
 * The page's own margin comes back when the panel closes. Media queries still see the full
 * window, as they would with a browser's own side panel docked over the page, so on a window
 * that would leave the page under MIN_PAGE wide the panel goes back to sitting on top.
 */
export function usePageRoom(px: () => number, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const html = document.documentElement;
    const before = { value: html.style.getPropertyValue("margin-right"), priority: html.style.getPropertyPriority("margin-right") };
    const transition = html.style.transition;
    html.style.transition = transition ? `${transition}, margin-right 160ms ease` : "margin-right 160ms ease";
    const apply = () => {
      const room = px();
      const want = window.innerWidth - room >= MIN_PAGE ? `${room}px` : "";
      if (html.style.getPropertyValue("margin-right") === want) return;
      if (want) html.style.setProperty("margin-right", want, "important");
      else if (before.value) html.style.setProperty("margin-right", before.value, before.priority);
      else html.style.removeProperty("margin-right");
      // Charts and other layouts that measure on resize redraw at the new width.
      window.dispatchEvent(new Event("resize"));
    };
    apply();
    window.addEventListener("resize", apply);
    return () => {
      window.removeEventListener("resize", apply);
      if (before.value) html.style.setProperty("margin-right", before.value, before.priority);
      else html.style.removeProperty("margin-right");
      html.style.transition = transition;
      window.dispatchEvent(new Event("resize"));
    };
    // `px` reads the window each time; only opening and closing matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
}
