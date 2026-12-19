import { createElement, type ElementType, type ReactNode } from "react";
import { POINT_EDIT } from "../config";

/**
 * The page's React contexts (theme, translations, router, store), for a draft's
 * preview: it renders in a root of its own, where hooks like useNavigate or
 * useTranslation would find no provider and throw.
 */

type Fiber = { tag: number; type: unknown; memoizedProps: { value?: unknown } | null; return: Fiber | null };
/** React's own number for a context provider, the same in React 18 and 19. */
const PROVIDER = 10;
const SAMPLE = 200;

type Provider = { type: ElementType; value: unknown };

function above(el: Element): Provider[] {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  const out: Provider[] = [];
  for (let at = key ? (el as unknown as Record<string, Fiber>)[key] : null; at; at = at.return)
    if (at.tag === PROVIDER) out.push({ type: at.type as ElementType, value: at.memoizedProps?.value });
  return out;
}

/** `children` inside the providers around the page's content, with the values they have now. */
export function withPageContext(children: ReactNode): ReactNode {
  // Some providers wrap only part of the page: take the element that has the most.
  let most: Provider[] = [];
  for (const el of [...document.querySelectorAll(`[${POINT_EDIT.attr}]`)].slice(0, SAMPLE)) {
    const found = above(el);
    if (found.length > most.length) most = found;
  }
  return most.reduce((inner, { type, value }) => createElement(type, { value }, inner), children);
}
