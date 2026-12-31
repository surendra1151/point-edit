import { Widen } from "./panels";
import { AtSign, Hand, MousePointerClick, Plus, Type } from "lucide-react";

const TIPS = [
  [MousePointerClick, "Click anything", "Its text, size, color and what it does show here."],
  [Hand, "Drag what's selected", "Moves it. Pull a corner to resize it."],
  [Type, "Double-click text", "To type over it."],
  [Plus, "Point between two parts", "And press + to add something there."],
  [AtSign, "Press @", "Lists everything you can add."],
] as const;

/** On the right while nothing is selected, where what's selected is changed: so the page doesn't move when it is. */
export const Hint = ({ width, bottom }: { width: number; bottom: number }) => (
  <section aria-label="How to edit" className="absolute right-4 top-4 overflow-y-auto rounded-2xl pe-panel p-4 text-xs" style={{ width, bottom }}>
    <div className="flex items-center justify-between">
      <p className="text-[15px] font-semibold">Nothing selected</p>
      <Widen part="right" />
    </div>
    <ul className="mt-4 space-y-4">
      {TIPS.map(([Icon, title, more]) => (
        <li key={title} className="flex gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/10 text-white/80">
            <Icon size={15} />
          </span>
          <span>
            <span className="block font-semibold">{title}</span>
            <span className="text-white/60">{more}</span>
          </span>
        </li>
      ))}
    </ul>
  </section>
);
