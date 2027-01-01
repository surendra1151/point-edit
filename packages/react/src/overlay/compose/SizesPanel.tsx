import type { AppScreens } from "@point-edit/core";
import { Eye, EyeOff, Monitor, Smartphone, Tablet } from "lucide-react";
import { heading } from "./SettingsPanel";
import { ownClasses, hiddenOn, sizesOf, typical, valueAt, type Size, type SizeName } from "./sizes";

/**
 * What differs by screen size for the selected part: whether changes to
 * it are for all sizes or one, where it shows, and what each has now.
 */

type Props = {
  el: Element;
  /** What gets the size, which may be a wrapper around it. */
  sized: Element;
  screens: AppScreens;
  /** The size looked at. */
  here?: Size;
  /** A dragged size is for that one only. */
  only: boolean;
  onOnly: (only: boolean) => void;
  onShow: (size: Size, shown: boolean) => void;
  /** Gives a size the width and height Desktop has. */
  onSame: (size: Size) => void;
  locked?: string;
};

const ICONS = { Phone: Smartphone, Tablet, Desktop: Monitor };
const widths = ({ from, to }: Size) => (!from ? `below ${to} px` : to === Infinity ? `${from} px and wider` : `${from} to ${to - 1} px`);

/** `w-64` as people say it. */
export function spoken(value: string | undefined): string {
  if (!value) return "auto";
  const v = value.replace(/^[wh]-/, "");
  if (/^\d+(?:\.\d+)?$/.test(v)) return `${Number(v) * 4} px`;
  const own = /^\[([\d.]+)px\]$/.exec(v);
  return own ? `${own[1]} px` : v;
}

/** Whether what's changed below it is for every screen or the one looked at. */
export function SizeScope({ here, only, onOnly, locked }: Pick<Props, "only" | "onOnly" | "locked"> & { here: Size }) {
  return (
    <div className="flex items-center gap-2 border-t border-white/10 px-4 py-2.5">
      <span className="w-20 shrink-0 text-xs text-white/70">Applies to</span>
      <div role="radiogroup" aria-label="Where a change applies" className="flex min-w-0 flex-1 rounded-md bg-white/5 p-0.5 text-[11px]">
        {[false, true].map((one) => (
          <button
            key={String(one)}
            type="button"
            role="radio"
            aria-checked={only === one}
            disabled={Boolean(locked)}
            title={one ? `At ${widths(here)}` : "On every screen"}
            onClick={() => onOnly(one)}
            className={`flex-1 rounded px-2 py-1 disabled:opacity-50 ${only === one ? "bg-white/15 font-semibold text-white" : "text-white/55 hover:text-white"}`}
          >
            {one ? `Only ${here.name}` : "All sizes"}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function SizesPanel({ el, sized, screens, onShow, onSame, locked }: Omit<Props, "here" | "only" | "onOnly">) {
  const sizes = sizesOf(screens);
  const why = screens.why ?? (sizes.length ? undefined : "Your app's Tailwind has no widths of the kind that tell a phone, a tablet and a desktop apart.");
  if (why)
    return (
      <section aria-label="Screen sizes" className="border-t border-white/10 px-4 py-3">
        <h3 className={heading}>Screen sizes</h3>
        <p className="text-xs text-white/60">{why}</p>
      </section>
    );
  const off = hiddenOn(el, screens);
  const own = ownClasses(sized);
  const has = (s: Size) => (["w", "h"] as const).map((p) => valueAt(own, p, typical(s), screens));
  const desktop = has(sizes[2]).join();
  const differs = sizes.some((s) => has(s).join() !== desktop);
  const shows = (name: SizeName) => !off.includes(name);
  return (
    <section aria-label="Screen sizes" className="border-t border-white/10 px-4 py-3">
      <h3 className={heading}>Screen sizes</h3>
      <p className="mb-1 text-xs text-white/70">Show on</p>
      <div role="group" aria-label="Show on" className="flex gap-1">
        {sizes.map((s) => {
          const Icon = shows(s.name) ? Eye : EyeOff;
          return (
            <button
              key={s.name}
              type="button"
              aria-label={`Show on ${s.name}`}
              aria-pressed={shows(s.name)}
              disabled={Boolean(locked)}
              title={`${shows(s.name) ? "Hide it" : "Show it"} on ${s.name}: ${widths(s)}`}
              onClick={() => onShow(s, !shows(s.name))}
              className={`flex flex-1 items-center justify-center gap-1 rounded px-1 py-1 text-[11px] disabled:opacity-50 ${shows(s.name) ? "bg-white/10 text-white hover:bg-white/15" : "bg-white/5 text-white/50 line-through hover:text-white"}`}
            >
              <Icon size={11} aria-hidden="true" /> {s.name}
            </button>
          );
        })}
      </div>
      {off.length === sizes.length && (
        <p role="alert" className="mt-2 text-xs text-amber-200">
          It's hidden on every size, so nobody sees it. Its code still runs. Delete it if you don't need it.
        </p>
      )}
      {differs && (
        <ul aria-label="Its size on each screen" className="mt-3 space-y-1 text-xs">
          {sizes.map((s) => {
            const Icon = ICONS[s.name];
            const [w, h] = has(s);
            return (
              <li key={s.name} className="flex h-6 items-center gap-2">
                <Icon size={12} aria-hidden="true" className="shrink-0 text-white/55" />
                <span className="w-14 text-white/70">{s.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={[w, h].filter(Boolean).join(" ")}>
                  {h || has(sizes[2])[1] ? `${spoken(w)} × ${spoken(h)}` : spoken(w)}
                </span>
                {[w, h].join() !== desktop && (
                  <button type="button" disabled={Boolean(locked)} aria-label={`Same as Desktop on ${s.name}`} title={`Give ${s.name} the size Desktop has`} onClick={() => onSame(s)} className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-white/80 hover:bg-white/10 disabled:opacity-50">
                    Same as Desktop
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
