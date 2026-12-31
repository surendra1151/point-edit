import type { DesignAnswer, DesignComponent, DesignRequest, DesignStyle, StyleKind } from "@point-edit/core";
import { runtimeConfig } from "../../config";

/** What the Design system tab and its popups share. */

export async function design(body: DesignRequest): Promise<DesignAnswer> {
  try {
    const res = await fetch(runtimeConfig().designEndpoint!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return ((await res.json().catch(() => null)) as DesignAnswer | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

export type Item = DesignComponent | DesignStyle;
export const isStyle = (item: Item): item is DesignStyle => "kind" in item;
export const keyOf = (item: Item) => (isStyle(item) ? `${item.kind}:${item.name}` : `component:${item.file}#${item.name}`);

export const SECTIONS: [StyleKind, string][] = [
  ["color", "Colors"],
  ["text", "Text sizes"],
  ["weight", "Font weights"],
  ["font", "Fonts"],
  ["spacing", "Spacing"],
  ["radius", "Corners"],
];
const SAMPLE: Record<StyleKind, string> = { color: "bg", text: "text", weight: "font", font: "font", spacing: "p", radius: "rounded" };

/** The class to write for it, or the value when it isn't one. */
export function writtenAs(s: Pick<DesignStyle, "kind" | "name" | "from">): string {
  if (s.kind === "radius" && s.name === "default") return "rounded";
  if (s.from === "code" && !s.name.startsWith("[")) return s.name;
  return `${SAMPLE[s.kind]}-${s.name}`;
}

export const label = (s: DesignStyle) => (s.kind === "color" ? s.name : writtenAs(s));
export const likeLabel = (s: DesignStyle) => (s.like && s.kind !== "color" ? writtenAs({ ...s, name: s.like }) : s.like);
export const times = (n: number) => (n === 0 ? "Not used" : n === 1 ? "Used once" : `Used ${n} times`);
export const size = (s: DesignStyle) => (s.name === "full" ? "fully round" : s.px !== undefined ? `${s.px}px` : s.value);
