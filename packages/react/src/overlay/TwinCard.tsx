import { POINT_EDIT } from "../config";
import { nearestSource } from "../inspect/componentInfo";

type Props = { tag: string; groups: Element[][]; onSkip: () => void; onUpdate: () => void };

/** After a kept change: other elements looked exactly the same (a parent's and its children's). Update them too? */
export default function TwinCard({ tag, groups, onSkip, onUpdate }: Props) {
  const where = [...new Set(groups.map((g) => nearestSource(g[0]).source?.component ?? "the page"))];
  return (
    <section
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      aria-label="Matching elements"
      className="fixed bottom-[124px] left-1/2 flex w-[min(600px,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2 rounded-2xl pe-panel p-2.5 text-xs text-white"
      style={{ zIndex: POINT_EDIT.zIndex + 2 }}
    >
      <p className="flex-1">
        The same {tag} is also in {where.join(", ")}. Update {groups.length > 1 ? "those" : "that"} too?
      </p>
      <button type="button" onClick={onSkip} className="rounded-md px-2 py-1 text-white/70 hover:bg-white/10">
        Only this one
      </button>
      <button
        type="button"
        onClick={onUpdate}
        className="rounded-md bg-white px-2 py-1 font-semibold text-black hover:bg-neutral-200"
      >
        Update all
      </button>
    </section>
  );
}
