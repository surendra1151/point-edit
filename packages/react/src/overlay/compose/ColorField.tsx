import { useEffect, useState } from "react";
import type { AppScreens, DesignStyle } from "@point-edit/core";
import { Ban, ChevronDown } from "lucide-react";
import { runtimeConfig } from "../../config";
import { design } from "../design/items";
import { toHex } from "../toHex";
import { box } from "./SettingsPanel";

/** A color of the selected part: the app's own first, then all of the theme's, then any other. */

/** Seen through, there's a checkerboard behind it. */
const CHECKS = "repeating-conic-gradient(#8888 0 25%, #fff 0 50%) 0 0 / 8px 8px";
const Dot = ({ css, className = "h-4 w-4" }: { css: string; className?: string }) => (
  <span aria-hidden="true" className={`block shrink-0 overflow-hidden rounded border border-white/25 ${className}`} style={{ background: CHECKS }}>
    <span className="block h-full w-full" style={{ background: css }} />
  </span>
);

const bare = (value: string) => value.replace(/\/(?:[\w.%-]+|\[[^\]]*\]|\([^)]*\))$/, "");
/** `slate-600/50` as "Slate 600, 50%", `[#64748b]` as "#64748b". */
export function colorName(value: string): string {
  const name = bare(value);
  const through = value.slice(name.length + 1).replace(/^\[(.*)\]$/, "$1");
  const own = /^[[(](?:color:)?(.*)[\])]$/.exec(name)?.[1].replace(/_/g, " ");
  const said = own ?? name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  return through ? `${said}, ${/^\d+$/.test(through) ? `${through}%` : through}` : said;
}

/** What the code uses now, most first. Kept until something is written. */
let used: Promise<DesignStyle[]> | null = null;
if (typeof window !== "undefined") for (const e of ["pe:written", "focus"]) window.addEventListener(e, () => (used = null));
const readUsed = () => (used ??= runtimeConfig().designEndpoint ? design({ action: "read" }).then((r) => (r.ok && "system" in r ? r.system.styles.filter((s) => s.kind === "color" && s.count > 0).sort((a, b) => b.count - a.count) : [])) : Promise.resolve([]));
const asClass = (s: DesignStyle) => (s.from === "code" ? `[${s.name.replace(/\s+/g, "_")}]` : s.name);

type Props = {
  name: string;
  /** As in the class; undefined when none here sets it. */
  value?: string;
  /** What it comes to on the page. */
  css: string;
  /** Said in place of a name, such as "A gradient". */
  instead?: string;
  colors: AppScreens["colors"];
  disabled?: boolean;
  /** What having none is called. */
  none: string;
  onChange: (value: string | null) => void;
};

export default function ColorField({ name, value, css, instead, colors, disabled, none, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<DesignStyle[] | null>(null);
  const [own, setOwn] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!open) return;
    let gone = false;
    void readUsed().then((s) => gone || setMine(s));
    return () => void (gone = true);
  }, [open, value]);
  const hex = toHex(css);
  const pick = (next: string | null) => {
    setOpen(false);
    onChange(next);
  };
  const known = new Map(colors?.map(([n, c]) => [n, c]));
  // The app's own names, then what the code uses besides.
  const app: [string, string][] = [
    ...(colors ?? []).filter((c) => c[2]).map(([n, c]) => [n, c] as [string, string]),
    ...(mine ?? []).filter((s) => s.from === "code" || known.has(s.name)).map((s) => [asClass(s), s.value] as [string, string]),
  ].filter(([n], i, list) => list.findIndex(([o]) => o === n) === i);
  const rest = (colors ?? []).filter((c) => !c[2] && !/^(?:transparent|current|inherit)$/.test(c[0]));
  const now = value && bare(value);
  const swatch = ([n, c]: readonly [string, string, ...unknown[]]) => (
    <button key={n} type="button" role="option" aria-selected={now === n} aria-label={colorName(n)} title={colorName(n)} onClick={() => pick(n)} className={`rounded p-0.5 hover:bg-white/25 ${now === n ? "bg-white" : ""}`}>
      <Dot css={c} className="h-5 w-5" />
    </button>
  );
  const written = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(own.trim()) ? own.trim().toLowerCase() : null;
  return (
    <div>
      <button type="button" aria-label={name} aria-expanded={open} disabled={disabled || !colors} title={colors ? undefined : "Your theme's colors are worked out in code, so change it there"} onClick={() => setOpen(!open)} className={`${box} flex items-center gap-2 text-left`}>
        <Dot css={css} />
        <span className="min-w-0 flex-1 truncate">{instead ?? (value ? colorName(value) : hex === null ? none : `${hex}, not set here`)}</span>
        <ChevronDown size={12} className={`shrink-0 text-white/55 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          className="mt-1 space-y-2 rounded-lg bg-white/5 p-2"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div role="listbox" aria-label={`${name}: in your app`}>
            <p className="mb-1 text-[10px] text-white/55">{app.length || !mine ? "In your app" : "Your app has no colors of its own yet"}</p>
            <div className="-mx-0.5 flex max-h-32 flex-wrap overflow-y-auto [scrollbar-color:#ffffff40_transparent]">{app.map(swatch)}</div>
          </div>
          {rest.length > 0 &&
            (all ? (
              <div role="listbox" aria-label={`${name}: all colors`} className="-mx-0.5 flex max-h-44 flex-wrap overflow-y-auto [scrollbar-color:#ffffff40_transparent]">
                {rest.map(swatch)}
              </div>
            ) : (
              <button type="button" onClick={() => setAll(true)} className="text-[11px] text-white/80 hover:underline">
                More colors
              </button>
            ))}
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (written) pick(`[${written}]`);
            }}
          >
            <input type="color" aria-label="Pick any color" value={written && written.length === 7 ? written : (hex ?? "#000000")} onChange={(e) => setOwn(e.target.value)} className="h-7 w-8 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
            <input aria-label="Any other color" placeholder="#4f46e5" value={own} onChange={(e) => setOwn(e.target.value)} spellCheck={false} className={`${box} font-mono`} />
            <button type="submit" disabled={!written} className="shrink-0 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-black hover:bg-neutral-200 disabled:opacity-40">
              Use
            </button>
          </form>
          {(value !== undefined || instead) && (
            <button type="button" onClick={() => pick(null)} className="flex items-center gap-1 text-[11px] text-white/80 hover:underline">
              <Ban size={11} aria-hidden="true" /> {none}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
