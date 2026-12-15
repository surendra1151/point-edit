import { useEffect, useState } from "react";
import type { PointEditEventDetail, PointEditEventType } from "@point-edit/core";

/**
 * A walkthrough of the whole flow that ticks itself off: it listens to the
 * "point-edit" events the overlay fires on window. Progress survives reloads,
 * since applying a change reloads the page.
 */

const STEPS: { done: PointEditEventType[]; title: string; how: string }[] = [
  {
    done: ["select"],
    title: "Pick a part",
    how: "Press Shift+D, then click a card on the canvas (or press C and click the page).",
  },
  {
    done: ["diagnose"],
    title: "Ask why it looks wrong",
    how: 'Open Diagnose, or ask "why is this overflowing?" on a recent deploy\'s file path.',
  },
  {
    done: ["preview"],
    title: "Ask for a change",
    how: 'Type a request in the command bar, such as "make it stand out".',
  },
  { done: ["keep"], title: "Keep it", how: "Compare with B, then press K." },
  {
    done: ["apply", "send"],
    title: "Apply to code, or hand it off",
    how: "Changes tab: Apply to code shows the diff first; or Send to editor / agent.",
  },
  {
    done: ["verified"],
    title: "See it verified",
    how: "After writing, the page reloads from source and checks each change.",
  },
];

const KEY = "acme:try-it";
const DEMO_PROMPTS = ["make it stand out", "make it a pill", "make the text bigger", "use a dark style"];

/** Browsers can block storage; progress then lasts until a reload. */
function saved(): Set<PointEditEventType> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}
function save(done: Set<PointEditEventType>) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...done]));
  } catch {
    // Blocked or full.
  }
}

export default function TryIt() {
  const [done, setDone] = useState<Set<PointEditEventType>>(saved);

  useEffect(() => {
    const onEvent = (e: Event) => {
      const { type } = (e as CustomEvent<PointEditEventDetail>).detail;
      setDone((prev) => {
        if (prev.has(type)) return prev;
        const next = new Set(prev).add(type);
        save(next);
        return next;
      });
    };
    window.addEventListener("point-edit", onEvent);
    return () => window.removeEventListener("point-edit", onEvent);
  }, []);

  // While Dev Mode is on its panels cover the page's edges, so the next step also shows at the top centre.
  const [devMode, setDevMode] = useState(() => document.documentElement.hasAttribute("data-pe-active"));
  useEffect(() => {
    const observer = new MutationObserver(() => setDevMode(document.documentElement.hasAttribute("data-pe-active")));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-pe-active"],
    });
    return () => observer.disconnect();
  }, []);

  const finished = STEPS.filter((s) => s.done.some((t) => done.has(t))).length;
  const next = STEPS.find((s) => !s.done.some((t) => done.has(t)));

  return (
    <>
      {devMode && (
        <p
          aria-live="polite"
          className="fixed left-1/2 top-3 z-20 w-max max-w-[min(520px,calc(100vw-2rem))] -translate-x-1/2 rounded-full bg-indigo-600 px-4 py-1.5 text-xs text-white shadow-lg"
        >
          <span className="font-semibold">
            Try it · {finished} of {STEPS.length}
          </span>
          {next ? ` · Next: ${next.title}. ${next.how}` : " · All done: from pointing at the page to verified code."}
        </p>
      )}
      <section aria-label="Try Point-and-Edit" className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-semibold text-indigo-950">Try Point-and-Edit</h2>
          <span className="text-xs text-indigo-700">
            {finished} of {STEPS.length}
          </span>
        </div>
        <div
          className="mt-2 h-1.5 rounded-full bg-indigo-100"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={STEPS.length}
          aria-valuenow={finished}
        >
          <div
            className="h-full rounded-full bg-indigo-500 transition-all"
            style={{ width: `${(finished / STEPS.length) * 100}%` }}
          />
        </div>
        <ol className="mt-4 space-y-2.5 text-sm">
          {STEPS.map((step, i) => {
            const ok = step.done.some((t) => done.has(t));
            return (
              <li key={step.title} className="flex gap-3" data-done={ok}>
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${ok ? "bg-indigo-600 text-white" : "bg-white text-indigo-700 ring-1 ring-indigo-200"}`}
                >
                  {ok ? "✓" : i + 1}
                </span>
                <span>
                  <span className={`font-medium ${ok ? "text-indigo-900/60 line-through" : "text-indigo-950"}`}>
                    {step.title}
                  </span>
                  <span className="block text-xs text-indigo-900/70">{step.how}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="mt-4 text-xs text-indigo-900/70">
          No API key? These requests get built-in demo answers: {DEMO_PROMPTS.map((p) => `"${p}"`).join(", ")}.
        </p>
        {finished > 0 && (
          <button
            type="button"
            onClick={() => {
              save(new Set());
              setDone(new Set());
            }}
            className="mt-3 text-xs font-medium text-indigo-700 underline underline-offset-2"
          >
            Start over
          </button>
        )}
      </section>
    </>
  );
}
