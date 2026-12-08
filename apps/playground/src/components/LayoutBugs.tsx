/**
 * Deliberate CSS bugs for the CSS Detective to diagnose.
 * Each one is a classic that wastes developer time.
 */
const tone = "emerald";

export default function LayoutBugs() {
  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-bold">Layout bugs</h2>

      {/* 1. Flex child stuck at min-width: auto, so the long path overflows instead of truncating. */}
      <div className="flex w-80 items-center gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <span className="h-8 w-8 shrink-0 rounded bg-indigo-500" />
        <div>
          <p className="truncate font-mono text-sm">src/components/dashboard/widgets/RevenueChartWithFilters.tsx</p>
        </div>
      </div>

      {/* 2. z-index has no effect: the tooltip's parent creates a stacking context via transform. */}
      <div className="relative h-24">
        <div className="absolute left-0 top-0 translate-x-0 rounded-lg bg-white p-3 shadow">
          Card with transform
          <span className="absolute left-4 top-10 z-50 rounded bg-slate-900 px-2 py-1 text-xs text-white">
            Tooltip (z-50)
          </span>
        </div>
        <div className="absolute left-24 top-8 z-10 h-16 w-48 rounded-lg bg-amber-200 p-3 text-sm">Covers the tooltip</div>
      </div>

      {/* 3. Conflicting utilities on one element: which padding wins? */}
      <button type="button" className="rounded bg-slate-900 p-2 p-6 text-white">
        Conflicting padding
      </button>

      {/* 4. Overridden: unlayered CSS in index.css beats the Tailwind text colour. */}
      <a href="#projects" className="legacy-link block text-indigo-600">
        Why isn't this link indigo?
      </a>

      {/* 5. A class built at runtime: Tailwind never sees "bg-emerald-450" written out, so it has no CSS. */}
      <span className={`inline-block rounded px-2 py-1 text-sm bg-${tone}-450`}>Status badge with no background</span>

      {/* 6. justify-between without flex does nothing. */}
      <div className="justify-between rounded-lg border border-slate-200 bg-white p-3 text-sm">
        <span>Left</span>
        <span>Should be on the right</span>
      </div>

      {/* 7. A dropdown cut off by its card's overflow-hidden. */}
      <div className="relative h-20 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white p-3 text-sm">
        Card with overflow-hidden
        <ul className="absolute left-3 top-12 w-48 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          <li className="px-3 py-1">Rename</li>
          <li className="px-3 py-1">Duplicate</li>
          <li className="px-3 py-1">Delete</li>
        </ul>
      </div>
    </section>
  );
}
