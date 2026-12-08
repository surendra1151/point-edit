export default function Activity() {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="mb-3 font-semibold">Activity</h2>
      <div className="relative space-y-2 text-sm">
        {/* The row's slide-in transform makes a stacking context, so its tooltip's z-50 only counts inside the row. */}
        <div className="relative translate-x-0 rounded-lg p-2">
          <span className="font-medium">Atlas</span> deployed to production
          <span className="absolute left-4 top-9 z-50 rounded bg-slate-900 px-2 py-1 text-xs text-white">Deployed by Priya</span>
        </div>
        <div className="relative z-10 rounded-lg bg-indigo-50 p-2">
          <span className="font-medium">Beacon</span> alert resolved
        </div>
        <div className="rounded-lg p-2">
          <span className="font-medium">Comet</span> preview ready
        </div>
      </div>
    </section>
  );
}
