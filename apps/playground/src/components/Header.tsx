const LINKS = ["Overview", "Projects", "Pricing", "Docs"];

export default function Header() {
  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/80 backdrop-blur">
      <nav className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
        <a href="#" className="text-lg font-bold tracking-tight">
          Acme<span className="text-indigo-600">.</span>
        </a>
        <ul className="flex gap-6 text-sm">
          {LINKS.map((label) => (
            <li key={label}>
              <a href="#" className="text-slate-600 hover:text-slate-900">
                {label}
              </a>
            </li>
          ))}
        </ul>
        <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
          All systems normal
        </span>
      </nav>
    </header>
  );
}
