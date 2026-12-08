type Project = { name: string; description: string; tag: string };

const PROJECTS: Project[] = [
  { name: "Atlas", description: "Design tokens synced from Figma to code.", tag: "Design" },
  { name: "Beacon", description: "Real-time uptime dashboards.", tag: "Monitoring" },
  { name: "Comet", description: "Edge functions with zero config.", tag: "Infra" },
  { name: "Drift", description: "Feature flags with gradual rollouts.", tag: "Product" },
  { name: "Ember", description: "Error tracking with source maps.", tag: "Monitoring" },
  { name: "Flux", description: "Typed state machines for React.", tag: "Library" },
];

function ProjectCard({ project, featured }: { project: Project; featured?: boolean }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">{project.name}</h3>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{project.tag}</span>
      </div>
      <p className="text-sm text-slate-600">{project.description}</p>
      {featured && <p className="mt-3 text-xs font-medium text-indigo-600">Featured</p>}
    </article>
  );
}

export default function ProjectGrid() {
  return (
    <section>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">Projects</h2>
        <div className="flex gap-2">
          <input
            type="search"
            placeholder="Search projects"
            className="w-56 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm"
          />
          <button type="button" className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700">
            Filter
          </button>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PROJECTS.map((project, i) => (
          <ProjectCard key={project.name} project={project} featured={i === 0} />
        ))}
      </div>
    </section>
  );
}
