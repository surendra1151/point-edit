export default function Welcome() {
  return (
    <section className="rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-3xl font-extrabold tracking-tight">Welcome back, Sam</h2>
      {/* Deliberately low contrast: the CSS Detective flags it. */}
      <p className="mt-2 max-w-xl text-slate-300">Three deploys went out today and error rates are down. Here's what changed.</p>
      <div className="mt-6 flex gap-3">
        <button
          type="button"
          className="rounded-lg bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-5 py-2.5 font-semibold text-white shadow-md"
        >
          New project
        </button>
        <button type="button" className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 font-semibold">
          Read the docs
        </button>
      </div>
    </section>
  );
}
