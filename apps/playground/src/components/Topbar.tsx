export default function Topbar() {
  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
        <h1 className="text-lg font-semibold">Overview</h1>
        <input
          type="search"
          placeholder="Search projects, deploys, people"
          aria-label="Search"
          className="hidden w-80 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm sm:block"
        />
        <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
          All systems normal
        </span>
      </div>
    </header>
  );
}
