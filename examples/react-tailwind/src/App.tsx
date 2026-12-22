import { useState } from "react";

export default function App() {
  const [reserved, setReserved] = useState(false);
  return (
    <main className="grid min-h-screen place-items-center bg-stone-950 p-5 text-stone-100">
      <section className="w-full max-w-md rounded-3xl bg-stone-900 p-9">
        <p className="text-xs font-bold tracking-widest text-lime-300">TEMPO / LIVE SESSION</p>
        <h1 className="mt-6 text-5xl font-semibold tracking-tight">After hours</h1>
        <p className="my-5 border-b border-dashed border-stone-600 pb-6">Friday · 8 PM · Studio 04</p>
        {/* Deliberate class conflict for the Diagnose exercise. */}
        <button
          type="button"
          aria-pressed={reserved}
          onClick={() => setReserved(!reserved)}
          className="w-full cursor-pointer rounded-xl bg-lime-300 p-2 p-6 font-bold text-stone-950"
        >
          {reserved ? "Release my spot" : "Reserve a spot"}
        </button>
        <p className="mt-6 text-sm text-stone-300">
          Press Shift+D, then C. Select the button and open Diagnose to find the conflicting padding.
        </p>
      </section>
    </main>
  );
}
