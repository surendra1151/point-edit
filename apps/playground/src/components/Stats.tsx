type Stat = { label: string; value: string; delta: string; tone: "emerald" | "rose" | "slate" };

const STATS: Stat[] = [
  { label: "Requests", value: "1.28M", delta: "+12%", tone: "emerald" },
  { label: "Error rate", value: "0.42%", delta: "−0.1 pt", tone: "emerald" },
  { label: "p95 latency", value: "182 ms", delta: "+9 ms", tone: "rose" },
  { label: "Deploys", value: "37", delta: "this week", tone: "slate" },
];

function StatCard({ stat }: { stat: Stat }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-500">{stat.label}</p>
      <p className="mt-1 text-2xl font-bold">{stat.value}</p>
      {/* Built at runtime: Tailwind never sees "bg-emerald-450" written out, so it has no CSS (and 450 isn't a shade). */}
      <span className={`mt-2 inline-block rounded px-1.5 py-0.5 text-xs font-medium bg-${stat.tone}-450`}>{stat.delta}</span>
    </div>
  );
}

export default function Stats() {
  return (
    <section aria-label="Key numbers" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {STATS.map((stat) => (
        <StatCard key={stat.label} stat={stat} />
      ))}
    </section>
  );
}
