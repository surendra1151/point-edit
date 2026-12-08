/**
 * Deliberate CSS bugs for the CSS Detective (Phase 2) to diagnose.
 * Each one is a classic that wastes developer time.
 */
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
    </section>
  );
}
