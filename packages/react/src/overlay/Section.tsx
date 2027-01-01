import type { ReactNode } from "react";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-white/10 px-4 py-3">
      <h3 className="mb-2 text-xs font-semibold text-white">{title}</h3>
      {children}
    </section>
  );
}
