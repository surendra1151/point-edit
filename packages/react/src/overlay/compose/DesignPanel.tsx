import { useEffect, useState, type ReactNode } from "react";
import type { AppScreens, Step } from "@point-edit/core";
import { ClipboardPaste, Copy, AlignCenter, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignJustify, AlignLeft, AlignRight, AlignStartHorizontal, AlignStartVertical, ArrowDown, ArrowRight, Square, SquareDashed, StretchHorizontal, StretchVertical, X } from "lucide-react";
import ColorField, { colorName } from "./ColorField";
import { taggedAt } from "./elements";
import { hasGradient, lookAt, looksDiffer, PLAIN, sameLook, setFill, setLook, SLOTS, type Kind } from "./look";
import { box, heading } from "./SettingsPanel";
import { ownClasses, setFor, sizesOf, typical, valueAt, type Size } from "./sizes";
import { copied } from "./styleClip";
import type { Expect, Restyle } from "./useEdits";

/**
 * How the selected part looks: its color, type, size, spacing, border and
 * arrangement, by the names and steps of the app's own theme. A change is for
 * all screen sizes or the one looked at, and what already differs by size
 * changes for that one.
 */

type Props = {
  el: Element;
  /** What gets the size, which may be a wrapper around it. */
  sized: Element;
  screens: AppScreens;
  /** The size looked at. */
  here?: Size;
  /** Changes are for that one only. */
  only: boolean;
  /** All sizes was picked, so also what differs becomes the same. */
  all: boolean;
  /** How many of it the page shows from the same code. */
  copies: number;
  onLook: (make: Restyle, what: string, done: string, expect?: Expect) => void;
  /** A width or height in pixels, or all the room there is. */
  onResize: (want: { w?: number; h?: number }) => void;
  onSized: (make: Restyle, done: string) => void;
  onCopy: () => void;
  onPaste: () => void;
  onSelect: (el: Element) => void;
  locked?: string;
};

const NOUN: Record<Kind, string> = { padding: "padding", margin: "margin", gap: "gap", text: "text size", align: "text alignment", direction: "direction", columns: "columns", items: "alignment", color: "text color", weight: "weight", background: "background", border: "border", line: "border color", radius: "corners", shadow: "shadow" };
const BORDERS: Step[] = [["0", 0], [PLAIN, 1], ["2", 2], ["4", 4], ["8", 8]];
/** Names a theme has for no value, or for all there is. */
const WORDS: Record<string, string> = { none: "None", full: "Round", [PLAIN]: "Standard" };
const COLORS = { color: "color", background: "background-color", line: "border-top-color" } as const;
const SIDE: Record<string, string> = { t: "Top", r: "Right", b: "Bottom", l: "Left", tl: "Top left", tr: "Top right", br: "Bottom right", bl: "Bottom left" };
const CSS: Record<string, string> = { t: "Top", r: "Right", b: "Bottom", l: "Left", x: "columnGap", y: "rowGap" };

export default function DesignPanel({ el, sized, screens, here, only, all, copies, onLook, onResize, onSized, onCopy, onPaste, onSelect, locked }: Props) {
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
    if (steps === BORDERS || step === 9999) return step ?? (written ? Number(written[1]) : Number(name) || null);
    return step != null ? Math.round(step * rem * 10 * minus) / 10 : written ? Number(written[1]) * minus : null;
  };
  const spoken = (value: string | undefined, steps?: Step[]) => {
    if (value === undefined) return "not set";
    const size = px(value.replace(/\/(?:[^\]/]+|\[[^\]]*\])$/, ""), steps);
    return size === null ? value.replace(/^\[(.*)\]$/, "$1").replace(/_/g, " ") : `${size} px`;
  };
  /** As people say it: `lg` of the corners is "8 px", and of the shadows "Lg". */
  const named = (kind: Kind, value: string | undefined): string => {
    if (value === undefined) return "not set";
    if (kind in COLORS) return colorName(value);
    if (kind === "border") return px(value, BORDERS) === 0 ? "None" : spoken(value, BORDERS);
    if (kind === "radius" && (value === "none" || value === "full")) return WORDS[value];
    if (kind === "weight" || kind === "shadow") return WORDS[value] ?? value.replace(/^\[(.*)\]$/, "$1").replace(/_/g, " ").replace(/^[a-z]/, (c) => c.toUpperCase());
    return spoken(value, stepsOf(kind));
  };
  const stepsOf = (kind: Kind): Step[] | undefined => {
    if (kind === "border") return BORDERS;
    if (kind === "radius") return screens.radius;
    if (kind === "weight") return screens.weights;
    if (kind === "shadow") return screens.shadows?.map(([n]) => [n, null]);
    return lengthsOf(kind);
  };
  const lengthsOf = (kind: Kind) => (kind === "text" ? screens.text : kind === "padding" || kind === "margin" || kind === "gap" ? screens.spacing : undefined);
  const change = (kind: Kind, slots: readonly string[], value: string | null, said = named(kind, value ?? undefined), more = "") => {
    const size = goesTo(kind);
    onLook((c) => setLook(c, kind, slots, value, size, screens), NOUN[kind], `${value === null ? ": it has none of its own now" : ` to ${said}`}${size ? ` on ${size.name} only` : ""}${more}`);
  };

  /** What it is per size, where that differs. */
  const differing = (kind: Kind) => {
    if (!looksDiffer(own, kind, screens)) return null;
    const summary = (s: Size) => {
      const v = now(kind, typical(s)).map((x) => (kind === "direction" ? (x ?? "row").replace("col", "column") : kind === "columns" && !x ? "1" : named(kind, x)));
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

  const select = (kind: Kind, slots: readonly string[], name: string, drawn: number | string, { auto, off }: { auto?: boolean; off?: boolean } = {}) => {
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
        {(value === undefined || !goesTo(kind)) && <option value="">{value === undefined && drawn ? `${typeof drawn === "number" ? `${Math.round(drawn * 10) / 10} px` : drawn}, not set here` : "Not set"}</option>}
        {!listed && value !== undefined && <option value={value}>{named(kind, value)}</option>}
        {auto && <option value="auto">Auto</option>}
        {steps?.map(([n, size]) => (
          <option key={n} value={n}>
            {kind === "border" || kind === "weight" || kind === "shadow" || n in WORDS ? named(kind, n) : size === null ? n : kind === "text" || kind === "radius" || !/^[\d.]+$/.test(n) ? `${n} · ${px(n, steps)} px` : `${px(n, steps)} px`}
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

  const color = (kind: "color" | "background" | "line", name: string, none: string) => {
    const gradient = kind === "background" && hasGradient(own);
    const pick = (value: string | null) => {
      const size = goesTo(kind);
      const css = value && (screens.colors?.find(([n]) => n === value)?.[1] ?? value.replace(/^\[(.*)\]$/, "$1").replace(/_/g, " "));
      onLook(
        (c) => (kind === "background" ? setFill(c, value, size, screens) : setLook(c, kind, SLOTS[kind], value, size, screens)),
        NOUN[kind],
        `${value === null ? ": it has none of its own now" : ` to ${colorName(value)}`}${size ? ` on ${size.name} only` : ""}`,
        css ? { property: COLORS[kind], css } : undefined,
      );
    };
    return row(kind, name, <ColorField name={name} value={now(kind)[0]} css={style.getPropertyValue(COLORS[kind])} instead={gradient ? "A gradient" : undefined} colors={screens.colors} disabled={Boolean(locked)} none={none} onChange={pick} />);
  };

  const box4 = (kind: "border" | "radius", name: string, order: string[], drawnAs: number) => (
    <Sides
      key={kind}
      name={name}
      uneven={new Set(now(kind)).size > 1}
      children={(each, toggle) =>
        row(
          kind,
          name,
          <div className="flex items-start gap-1">
            <div className={`min-w-0 flex-1 ${each ? "grid grid-cols-2 gap-1" : ""}`}>
              {each
                ? order.map((slot) => (
                    <label key={slot} className="block text-[10px] text-white/50">
                      {SIDE[kind === "border" ? slot[1] : slot]}
                      {select(kind, [slot], `${name}, ${SIDE[kind === "border" ? slot[1] : slot].toLowerCase()}`, 0)}
                    </label>
                  ))
                : select(kind, SLOTS[kind], name, drawnAs)}
            </div>
            {toggle}
          </div>,
        )
      }
    />
  );

  const sizing = (side: "w" | "h", name: string) => {
    const value = valueAt(ownClasses(sized), side, at, screens);
    const mode = !value || /-(?:auto|fit|min|max)$/.test(value) ? (value && !value.endsWith("auto") ? "fit" : "auto") : value.endsWith("-full") ? "full" : "fixed";
    const size = Math.round((sized as HTMLElement).offsetWidth === undefined ? 0 : side === "w" ? (sized as HTMLElement).offsetWidth : (sized as HTMLElement).offsetHeight);
    const set = (to: string) => {
      if (to === "fixed") return onResize({ [side]: size });
      if (to === "full" && side === "w") return onResize({ w: Infinity });
      const only = here && (goesToSize ? here : null);
      const cls = to === "auto" ? null : `${side}-${to}`;
      onSized((c) => {
        const done = setFor(c, side, cls, only ?? null, screens);
        return "why" in done && cls === null ? setFor(c, side, `${side}-auto`, only ?? null, screens) : done;
      }, `: its ${name.toLowerCase()} ${to === "auto" ? "goes by what's in and around it" : to === "fit" ? "fits what's in it" : "fills the room"} now${only ? ` on ${only.name} only` : ""}`);
    };
    return (
      <div role="group" aria-label={name} className="flex items-center gap-2 py-1">
        <span className="w-20 shrink-0 text-xs text-white/70">{name}</span>
        <select aria-label={name} disabled={Boolean(locked)} value={mode} onChange={(e) => set(e.target.value)} className={box}>
          <option value="auto">Automatic</option>
          <option value="full">Fills the room</option>
          <option value="fit">Fits what's in it</option>
          <option value="fixed">Own size</option>
        </select>
        <Pixels name={`${name} in pixels`} value={size} disabled={Boolean(locked)} onChange={(n) => onResize({ [side]: n })} />
      </div>
    );
  };
  /** A size is for one screen when that was picked. */
  const goesToSize = only;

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
      low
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

  const words = Boolean(el.textContent?.trim()) || writes;
  const clip = copied();
  const press = "flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2 py-1.5 text-xs text-white hover:bg-white/15 disabled:opacity-40";
  const part = "border-t border-white/10 px-4 py-3";
  const bordered = ["Top", "Right", "Bottom", "Left"].some((s) => parseFloat(style[`border${s}Width` as "borderTopWidth"]) > 0);
  return (
    <section aria-label="Design">
      {copies > 1 && (
        <p className="border-t border-white/10 px-4 py-2.5 text-[11px] text-white/70">
          The page shows this {copies} times from the same code, so a change here shows in all of them.
        </p>
      )}
      <div className="flex gap-2 border-t border-white/10 px-4 py-2.5">
        <button type="button" onClick={onCopy} title="Copy its colors, type, border, corners, shadow and padding (Alt+Cmd/Ctrl+C)" className={press}>
          <Copy size={12} /> Copy style
        </button>
        <button type="button" onClick={onPaste} disabled={!clip || Boolean(locked)} title={clip ? `Give it the style of ${clip.from} (Alt+Cmd/Ctrl+V)` : "Copy the style of another part first"} className={press}>
          <ClipboardPaste size={12} /> Paste style
        </button>
      </div>
      {words && (
        <div className={part}>
          <h3 className={heading}>Text</h3>
          {color("color", "Text color", "No color of its own")}
          {writes && row("text", "Text size", select("text", SLOTS.text, "Text size", parseFloat(style.fontSize)))}
          {row("weight", "Weight", select("weight", SLOTS.weight, "Weight", style.fontWeight))}
      {style.display !== "inline" &&
            Boolean(el.textContent?.trim()) &&
            row(
              "align",
              "Align text",
              choice("align", "align", [["left", "Left", <AlignLeft key="i" size={12} />], ["center", "Center", <AlignCenter key="i" size={12} />], ["right", "Right", <AlignRight key="i" size={12} />], ["justify", "Justify", <AlignJustify key="i" size={12} />]], align),
            )}
        </div>
      )}
      <div className={part}>
        <h3 className={heading}>Background and border</h3>
        {color("background", "Background", "No background")}
        {box4("border", "Border", ["bt", "bb", "bl", "br"], bordered ? parseFloat(style.borderTopWidth) : 0)}
        {bordered && color("line", "Border color", "No color of its own")}
        {box4("radius", "Corners", ["tl", "tr", "bl", "br"], parseFloat(style.borderTopLeftRadius) || 0)}
        {row("shadow", "Shadow", select("shadow", SLOTS.shadow, "Shadow", ""))}
      </div>
      <div className={part}>
        <h3 className={heading}>Size and spacing</h3>
        {sizing("w", "Width")}
        {sizing("h", "Height")}
        {spacing("padding", "Padding")}
        {spacing("margin", "Margin")}
      </div>
      {(flex || grid) && (
        <div className={part}>
          <h3 className={heading}>What's in it</h3>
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
        </div>
      )}
      {locked && <p className="px-4 pb-3 text-xs text-white/60">{locked}</p>}
    </section>
  );
}

/** A size as a number: typed, and written on Enter or when it's left. */
function Pixels({ name, value, disabled, onChange }: { name: string; value: number; disabled: boolean; onChange: (px: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <span className="flex shrink-0 items-center gap-1 text-[11px] text-white/55">
      <input
        aria-label={name}
        inputMode="numeric"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const n = Math.round(Number(text));
          if (n > 0 && n !== value) onChange(n);
          else setText(String(value));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key !== "Escape") return;
          e.stopPropagation();
          setText(String(value));
        }}
        className={`${box} !w-14 text-right`}
      />
      px
    </span>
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
function Sides({ name, uneven, low, children }: { name: string; uneven: boolean; /** Beside fields with a label above them. */ low?: boolean; children: (each: boolean, toggle: ReactNode) => ReactNode }) {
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
      className={`${low ? "mt-4" : "mt-1"} shrink-0 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-40`}
    >
      {each ? <SquareDashed size={13} /> : <Square size={13} />}
    </button>,
  );
}
