const DEPLOYS = [
  { project: "Atlas", file: "src/components/dashboard/widgets/RevenueChartWithFilters.tsx", when: "4 min ago" },
  { project: "Beacon", file: "src/alerts/rules.ts", when: "1 h ago" },
  { project: "Comet", file: "functions/edge/geo.ts", when: "3 h ago" },
];

export default function Deploys() {
  return (
    // overflow-hidden keeps the rounded corners clean, and also cuts off the open row menu.
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <h2 className="border-b border-slate-200 px-4 py-3 font-semibold">Recent deploys</h2>
      <ul className="divide-y divide-slate-100 text-sm">
        {DEPLOYS.map((d, i) => (
          <li key={d.project} className="relative flex items-center gap-4 px-4 py-3">
            <span className="w-20 shrink-0 font-medium">{d.project}</span>
            {/* The path's wrapper is a flex item at min-width: auto, so it overflows instead of truncating. */}
            <div className="flex w-80 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
              <div>
                <p className="truncate font-mono text-xs text-slate-600">{d.file}</p>
              </div>
            </div>
            <span className="ml-auto text-slate-500">{d.when}</span>
            {i === DEPLOYS.length - 1 && (
              <ul className="absolute right-4 top-6 w-40 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
                <li className="px-3 py-1">Rename</li>
                <li className="px-3 py-1">Redeploy</li>
                <li className="px-3 py-1">Delete</li>
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
