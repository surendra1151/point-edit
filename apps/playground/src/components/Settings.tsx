export default function Settings() {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 className="font-semibold">Workspace settings</h2>
      <div className="mt-4 space-y-4 text-sm">
        <label className="block">
          <span className="text-slate-600">Workspace name</span>
          <input defaultValue="Acme Inc." className="mt-1 block w-72 rounded-lg border border-slate-200 px-3 py-1.5" />
        </label>
        {/* justify-between without flex does nothing: "On" stays on the left. */}
        <div className="justify-between rounded-lg border border-slate-200 p-3">
          <span>Weekly summary email</span>
          <span className="font-medium text-emerald-700">On</span>
        </div>
        {/* Unlayered CSS in index.css beats the Tailwind text colour. */}
        <a href="#billing" className="legacy-link block text-indigo-600">
          Manage billing
        </a>
        {/* Two padding classes: which one wins? */}
        <button type="button" className="rounded-lg bg-slate-900 p-2 p-6 font-semibold text-white">
          Save changes
        </button>
      </div>
    </section>
  );
}
