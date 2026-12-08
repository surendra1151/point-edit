export default function Hero() {
  return (
    <section className="space-y-6 text-center">
      <h1 className="text-5xl font-extrabold tracking-tight">Ship interfaces faster</h1>
      {/* Deliberately low contrast: the inspector should flag this. */}
      <p className="mx-auto max-w-xl text-lg text-slate-300">
        Point at anything, see the component and the line that made it.
      </p>
      <div className="flex justify-center gap-3">
        <button
          type="button"
          className="rounded-lg bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-5 py-2.5 font-semibold text-white shadow-md"
        >
          Get started
        </button>
        <button type="button" className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 font-semibold">
          Read the docs
        </button>
      </div>
    </section>
  );
}
