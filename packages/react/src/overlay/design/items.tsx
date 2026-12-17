import { BadgeCheck, Check } from "lucide-react";
import type { DesignAnswer, DesignComponent, DesignKind, DesignRequest, DesignStyle, StyleKind } from "@point-edit/core";
import { can, runtimeConfig } from "../../config";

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
export const kindOf = (item: Item): DesignKind => (isStyle(item) ? item.kind : "component");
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

export function ApproveButton({ item: { approved }, name, onApprove }: { item: Item; name: string; onApprove: () => void }) {
  const current = approved && !approved.changed;
  if (!can("design")) return null;
  return (
    <button
      type="button"
      aria-pressed={Boolean(current)}
      aria-label={current ? `${name} is approved. Take the approval back` : `Approve ${name}${approved ? " again" : ""}`}
      title={
        approved
          ? `${approved.changed ? "Changed since it was approved" : "Approved"}${approved.by ? ` by ${approved.by}` : ""} on ${approved.at}`
          : "Make this the one your team should use"
      }
      onClick={onApprove}
      className={`mt-auto inline-flex items-center gap-1 self-start rounded-md px-1.5 py-1 text-[11px] font-semibold ${current ? "bg-emerald-500/20 text-emerald-200" : approved ? "bg-amber-300/20 text-amber-100" : "bg-white/10 text-white/80 hover:bg-white/15"}`}
    >
      {current ? <BadgeCheck size={12} /> : <Check size={12} />}
      {current ? "Approved" : approved ? "Changed: approve again" : "Approve"}
    </button>
  );
}
