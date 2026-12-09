import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import Welcome from "./components/Welcome";
import TryIt from "./components/TryIt";
import Stats from "./components/Stats";
import LiveTraffic from "./components/LiveTraffic";
import Activity from "./components/Activity";
import Deploys from "./components/Deploys";
import ProjectGrid from "./components/ProjectGrid";
import Settings from "./components/Settings";

/**
 * Acme Console: a realistic dashboard for trying Point-and-Edit end to end.
 * It has repeated components (stat cards, project cards), a canvas chart drawn
 * every frame (Freeze, canvas detection), and deliberate CSS bugs where they'd
 * really happen, for the CSS Detective: a path that won't truncate and a menu
 * cut off (Deploys), a trapped tooltip (Activity), a class built at runtime
 * (Stats), low contrast (Welcome), and conflicting, overridden and inactive
 * classes (Settings).
 */
export default function App() {
  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <Sidebar />
      <div className="min-w-0 flex-1">
        <Topbar />
        <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
          <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
            <Welcome />
            <TryIt />
          </div>
          <Stats />
          <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
            <LiveTraffic />
            <Activity />
          </div>
          <Deploys />
          <ProjectGrid />
          <Settings />
        </main>
      </div>
    </div>
  );
}
