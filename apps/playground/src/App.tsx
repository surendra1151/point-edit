import Header from "./components/Header";
import Hero from "./components/Hero";
import ProjectGrid from "./components/ProjectGrid";
import LayoutBugs from "./components/LayoutBugs";
import LiveTraffic from "./components/LiveTraffic";

/**
 * A small, realistic page for exercising Point-and-Edit:
 * repeated components (instances), gradients and low contrast (contrast
 * panel), animation (Freeze, Phase 1) and deliberate layout bugs (CSS
 * Detective, Phase 2).
 */
export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Header />
      <main className="mx-auto max-w-5xl space-y-16 px-6 py-12">
        <Hero />
        <ProjectGrid />
        <LiveTraffic />
        <LayoutBugs />
      </main>
    </div>
  );
}
