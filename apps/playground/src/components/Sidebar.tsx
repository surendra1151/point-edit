const NAV = ["Overview", "Projects", "Deployments", "Analytics", "Settings"];

export default function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-slate-200 bg-white px-4 py-5 md:flex">
      <a href="#" className="mb-8 px-2 text-lg font-bold tracking-tight">
        Acme<span className="text-indigo-600">.</span> <span className="text-sm font-medium text-slate-400">Console</span>
      </a>
      <nav aria-label="Main">
        <ul className="space-y-1 text-sm">
          {NAV.map((label, i) => (
            <li key={label}>
              <a
                href="#"
                className={`block rounded-lg px-3 py-2 ${i === 0 ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`}
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto flex items-center gap-3 rounded-lg border border-slate-200 p-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-indigo-600 text-xs font-semibold text-white">SK</span>
        <div className="text-sm">
          <p className="font-medium">Sam Kim</p>
          <p className="text-xs text-slate-500">Acme Inc.</p>
        </div>
      </div>
    </aside>
  );
}
