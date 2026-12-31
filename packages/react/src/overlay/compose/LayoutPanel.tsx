import { useState, type ReactNode } from "react";
import type { AppScreens, Step } from "@point-edit/core";
import { AlignCenter, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignJustify, AlignLeft, AlignRight, AlignStartHorizontal, AlignStartVertical, ArrowDown, ArrowRight, Square, SquareDashed, StretchHorizontal, StretchVertical, X } from "lucide-react";
import { taggedAt } from "./elements";
import { lookAt, looksDiffer, sameLook, setLook, SLOTS, type Kind } from "./look";
import { box, heading } from "./SettingsPanel";
import { ownClasses, sizesOf, typical, type Size } from "./sizes";
import type { Restyle } from "./useEdits";

/**
 * Spacing, text and arrangement of the selected part, by the steps of the
 * app's own theme. A change is for all screen sizes or the one looked at,
 * and what already differs by size changes for that one.
 */

type Props = {
  el: Element;
  screens: AppScreens;
  /** The size looked at. */
  here?: Size;
  /** Changes are for that one only. */
  only: boolean;
  /** All sizes was picked, so also what differs becomes the same. */
  all: boolean;
  onLook: (make: Restyle, what: string, done: string) => void;
  onSelect: (el: Element) => void;
  locked?: string;
};

const NOUN: Record<Kind, string> = { padding: "padding", margin: "margin", gap: "gap", text: "text size", align: "text alignment", direction: "direction", columns: "columns", items: "alignment" };
const SIDE: Record<string, string> = { t: "Top", r: "Right", b: "Bottom", l: "Left" };
const CSS: Record<string, string> = { t: "Top", r: "Right", b: "Bottom", l: "Left", x: "columnGap", y: "rowGap" };

export default function LayoutPanel({ el, screens, here, only, all, onLook, onSelect, locked }: Props) {
  const own = ownClasses(el);
  const sizes = sizesOf(screens);
  const style = getComputedStyle(el);
  const page = el.ownerDocument.defaultView;
  /** Steps are in rem, which an app can make bigger or smaller. */
  const rem = (parseFloat(page?.getComputedStyle(el.ownerDocument.documentElement).fontSize ?? "") || 16) / 16;
  const at = here ? typical(here) : (page?.innerWidth ?? 1440);
  const flex = style.display.endsWith("flex");
  const grid = style.display.endsWith("grid");
  const writes = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) || /^(?:INPUT|TEXTAREA|SELECT)$/.test(el.tagName);

  const now = (kind: Kind, width = at) => lookAt(own, kind, width, screens);
  /** The size a change is for; null for all. */
  const goesTo = (kind: Kind) => (here && (only || (!all && looksDiffer(own, kind, screens))) ? here : null);
  const px = (value: string, steps?: Step[]): number | null => {
    const minus = value.startsWith("-") ? -1 : 1;
    const name = value.replace(/^-/, "");
    const step = steps?.find(([n]) => n === name)?.[1];
    const written = /^\[(-?[\d.]+)px\]$/.exec(name);
    return step != null ? Math.round(step * rem * 10 * minus) / 10 : written ? Number(written[1]) * minus : null;
  };
  const spoken = (value: string | undefined, steps?: Step[]) => {
    if (value === undefined) return "not set";
    const size = px(value.replace(/\/(?:[^\]/]+|\[[^\]]*\])$/, ""), steps);
    return size === null ? value.replace(/^\[(.*)\]$/, "$1").replace(/_/g, " ") : `${size} px`;
  };
  const stepsOf = (kind: Kind) => (kind === "text" ? screens.text : kind === "padding" || kind === "margin" || kind === "gap" ? screens.spacing : undefined);
  const change = (kind: Kind, slots: readonly string[], value: string | null, said = spoken(value ?? undefined, stepsOf(kind)), more = "") => {
    const size = goesTo(kind);
    onLook((c) => setLook(c, kind, slots, value, size, screens), NOUN[kind], `${value === null ? ": it has none of its own now" : ` to ${said}`}${size ? ` on ${size.name} only` : ""}${more}`);
  };

  /** What it is per size, where that differs. */
  const differing = (kind: Kind) => {
    if (!looksDiffer(own, kind, screens)) return null;
    const summary = (s: Size) => {
      const v = now(kind, typical(s)).map((x) => (kind === "direction" ? (x ?? "row").replace("col", "column") : kind === "columns" && !x ? "1" : spoken(x, stepsOf(kind))));
      if (new Set(v).size === 1) return v[0];
      const short = v.map((x) => x.replace(/ px$/, "").replace("not set", "–"));
      return (v.length === 4 && v[0] === v[2] && v[1] === v[3] ? [short[1], short[0]] : short).join(v.length === 4 && (v[0] !== v[2] || v[1] !== v[3]) ? " " : " × ");
    };
    const desktop = sizes[2];
    const last = now(kind, typical(desktop)).join();
    return (
      <ul aria-label={`${NOUN[kind]} on each screen`} className="mt-1 flex flex-wrap gap-1 text-[10px] text-white/60">
        {sizes.map((s) => (
          <li key={s.name} className={`flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 ${s.name === here?.name ? "text-white" : ""}`}>
            {s.name} {summary(s)}
            {now(kind, typical(s)).join() !== last && (
              <button
                type="button"
                disabled={Boolean(locked)}
                aria-label={`Same ${NOUN[kind]} on ${s.name} as on Desktop`}
                title={`Give ${s.name} the ${NOUN[kind]} Desktop has`}
                onClick={() => onLook((c) => sameLook(c, kind, s, desktop, screens), NOUN[kind], `: ${s.name} has what Desktop has now`)}
                className="text-white/50 hover:text-white"
              >
                <X size={10} />
              </button>
            )}
          </li>
        ))}
      </ul>
    );
  };

  const row = (kind: Kind, name: string, controls: ReactNode, note?: ReactNode) => (
    <div role="group" aria-label={name} className="py-1">
      <div className="flex items-start gap-2">
        <span className="w-20 shrink-0 pt-1 text-xs text-white/70">
          {name}
          {!only && goesTo(kind) && <span className="block text-[10px] text-white/80">{here!.name} only</span>}
        </span>
        <div className="min-w-0 flex-1">{controls}</div>
      </div>
      {differing(kind)}
      {note}
    </div>
  );

  const select = (kind: Kind, slots: readonly string[], name: string, drawn: number, { auto, off }: { auto?: boolean; off?: boolean } = {}) => {
    const steps = stepsOf(kind);
    const values = now(kind).filter((_, i) => slots.includes(SLOTS[kind][i]));
    const mixed = new Set(values).size > 1;
    const full = values[0];
    const tail = kind === "text" ? (/\/(?:[^\]/]+|\[[^\]]*\])$/.exec(full ?? "")?.[0] ?? "") : "";
    const value = full?.slice(0, full.length - tail.length);
    const listed = value !== undefined && (steps?.some(([n]) => n === value) || (auto && value === "auto"));
    const title = !steps ? "Your theme's steps are worked out in code, so change it there" : name;
    return (
      <select
        aria-label={name}
        title={title}
        disabled={Boolean(locked) || off || !steps}
        value={mixed ? "~mixed" : (value ?? "")}
        onChange={(e) => change(kind, slots, e.target.value ? e.target.value + tail : null)}
        className={box}
      >
        {mixed && <option value="~mixed">Mixed</option>}
        {(value === undefined || !goesTo(kind)) && <option value="">{value === undefined && drawn ? `${Math.round(drawn * 10) / 10} px, not set here` : "Not set"}</option>}
        {!listed && value !== undefined && <option value={value}>{spoken(value, steps)}</option>}
        {auto && <option value="auto">Auto</option>}
        {steps?.map(([n, size]) => (
          <option key={n} value={n}>
            {size === null ? n : kind === "text" || !/^[\d.]+$/.test(n) ? `${n} · ${px(n, steps)} px` : `${px(n, steps)} px`}
          </option>
        ))}
      </select>
    );
  };

  const choice = (kind: Kind, slot: string, options: [value: string, name: string, icon?: ReactNode][], current: string | undefined, more?: (value: string) => string) => (
    <div role="radiogroup" aria-label={NOUN[kind]} className="flex rounded-md bg-white/5 p-0.5 text-[11px]">
      {options.map(([value, name, icon]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          aria-label={name}
          title={name}
          disabled={Boolean(locked)}
          onClick={() => (now(kind)[0] === value && !all ? undefined : change(kind, [slot], value, name.toLowerCase(), more?.(value)))}
          className={`flex flex-1 items-center justify-center gap-1 rounded px-1 py-1 disabled:opacity-50 ${current === value ? "bg-white/15 font-semibold text-white" : "text-white/55 hover:text-white"}`}
        >
          {icon ?? name}
        </button>
      ))}
    </div>
  );

  const drawn = (kind: "padding" | "margin", side: string) => parseFloat(style[`${kind}${CSS[side]}` as "paddingTop"]) || 0;
  const parent = taggedAt(el.parentElement);
  const spaced = (axis: "x" | "y") => Boolean(parent && ownClasses(parent).some((c) => new RegExp(`(?:^|:)-?space-${axis}-`).test(c)));
  const byParent = { x: spaced("x"), y: spaced("y") };

  /** Whoever inside has a width of its own can look off once it's a column, or the other way round. */
  const wide = flex ? [...el.children].filter((c) => ownClasses(c).some((w) => /(?:^|:)(?:w-(?!auto)|basis-|flex-1|grow)/.test(w))).length : 0;
  const parts = wide === 1 ? "1 part inside has" : `${wide} parts inside have`;
  const direction = now("direction")[0] ?? style.flexDirection.replace("column", "col");
  const [Start, Center, End, Stretch] = flex && direction.startsWith("col") ? [AlignStartVertical, AlignCenterVertical, AlignEndVertical, StretchHorizontal] : [AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, StretchVertical];
  const columns = now("columns")[0];
  const count = style.gridTemplateColumns.split(" ").filter(Boolean).length;
  const align = (now("align")[0] ?? style.textAlign).replace("start", "left").replace("end", "right");

  const spacing = (kind: "padding" | "margin", name: string) => (
    <Sides
      key={kind}
      name={name}
      uneven={((v) => v[0] !== v[2] || v[1] !== v[3])(now(kind))}
      children={(each, toggle) =>
        row(
          kind,
          name,
          <div className="flex items-start gap-1">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-1">
              {(each ? ["t", "b", "l", "r"].map((s) => [s]) : [["l", "r"], ["t", "b"]]).map((sides) => {
                const across = sides[0] === "l" || sides[0] === "r";
                const label = each ? SIDE[sides[0]] : across ? "Left and right" : "Top and bottom";
                return (
                  <label key={sides.join("")} className="block text-[10px] text-white/50">
                    <span className="flex items-center gap-1">
                      <SideIcon sides={sides} />
                      {label}
                    </span>
                    {select(kind, sides.map((s) => kind[0] + s), `${name}, ${label.toLowerCase()}`, drawn(kind, sides[0]), { auto: kind === "margin", off: kind === "margin" && screens.old && byParent[across ? "x" : "y"] })}
                  </label>
                );
              })}
            </div>
            {toggle}
          </div>,
          kind === "margin" && (byParent.x || byParent.y) && (
            <p className="mt-1 text-[11px] text-white/60">
              Some of the space around it comes from the box it's in.{" "}
              <button type="button" onClick={() => onSelect(parent!)} className="text-white/80 hover:underline">
                Select that box
              </button>
            </p>
          ),
        )
      }
    />
  );

  return (
    <section aria-label="Layout" className="border-t border-white/10 px-4 py-3">
      <h3 className={heading}>Layout</h3>
      {flex &&
        row(
          "direction",
          "Arrange",
          choice("direction", "dir", [["row", "Row", <ArrowRight key="i" size={12} />], ["col", "Column", <ArrowDown key="i" size={12} />]], direction, () => (wide ? `. ${parts} a width of ${wide === 1 ? "its" : "their"} own, so see how it looks` : "")),
        )}
      {grid &&
        row(
          "columns",
          "Columns",
          <select aria-label="Number of columns" disabled={Boolean(locked)} value={columns ?? ""} onChange={(e) => change("columns", ["cols"], e.target.value || null, e.target.value)} className={box}>
            {(columns === undefined || !goesTo("columns")) && <option value="">{columns === undefined ? `${count}, not set here` : "Not set"}</option>}
            {columns !== undefined && !/^(?:[1-9]|1[0-2])$/.test(columns) && <option value={columns}>{spoken(columns)}</option>}
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={String(i + 1)}>
                {i + 1}
              </option>
            ))}
          </select>,
        )}
      {(flex || grid) &&
        row(
          "items",
          "Align items",
          choice("items", "items", [["start", "Start", <Start key="i" size={13} />], ["center", "Center", <Center key="i" size={13} />], ["end", "End", <End key="i" size={13} />], ["stretch", "Stretch", <Stretch key="i" size={13} />]], now("items")[0] ?? style.alignItems.replace("normal", "stretch").replace("flex-", "")),
        )}
      {(flex || grid) &&
        row(
          "gap",
          "Gap",
          now("gap")[0] === now("gap")[1] ? (
            select("gap", SLOTS.gap, "Gap", parseFloat(style.columnGap) || 0)
          ) : (
            <div className="grid grid-cols-2 gap-1">
              {(["x", "y"] as const).map((axis) => (
                <label key={axis} className="block text-[10px] text-white/50">
                  {axis === "x" ? "Between columns" : "Between rows"}
                  {select("gap", [`g${axis}`], axis === "x" ? "Gap between columns" : "Gap between rows", parseFloat(style[CSS[axis] as "rowGap"]) || 0)}
                </label>
              ))}
            </div>
          ),
        )}
      {spacing("padding", "Padding")}
      {spacing("margin", "Margin")}
      {writes && row("text", "Text size", select("text", SLOTS.text, "Text size", parseFloat(style.fontSize)))}
      {style.display !== "inline" &&
        Boolean(el.textContent?.trim()) &&
        row(
          "align",
          "Align text",
          choice("align", "align", [["left", "Left", <AlignLeft key="i" size={12} />], ["center", "Center", <AlignCenter key="i" size={12} />], ["right", "Right", <AlignRight key="i" size={12} />], ["justify", "Justify", <AlignJustify key="i" size={12} />]], align),
        )}
      {locked && <p className="mt-2 text-xs text-white/60">{locked}</p>}
    </section>
  );
}

/** A box with the sides a value is for drawn strong. */
const SideIcon = ({ sides }: { sides: string[] }) => (
  <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" aria-hidden="true">
    <rect x="1" y="1" width="9" height="9" opacity="0.3" />
    {sides.map((s) => (
      <path key={s} d={{ t: "M0 1h11", b: "M0 10h11", l: "M1 0v11", r: "M10 0v11" }[s]} stroke="#fff" strokeWidth="1.6" />
    ))}
  </svg>
);

/** Two values, or one for each side: always when they aren't in pairs. */
function Sides({ name, uneven, children }: { name: string; uneven: boolean; children: (each: boolean, toggle: ReactNode) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const each = open || uneven;
  return children(
    each,
    <button
      type="button"
      aria-label={`${name}: set each side`}
      title={uneven ? "Its sides differ" : each ? "Set two sides at once" : "Set each side"}
      aria-pressed={each}
      disabled={uneven}
      onClick={() => setOpen(!open)}
      className="mt-4 shrink-0 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-40"
    >
      {each ? <SquareDashed size={13} /> : <Square size={13} />}
    </button>,
  );
}
