import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import type { SourceView } from "@point-edit/core";
import { runtimeConfig } from "../config";
import type { SourceLocation } from "../inspect/componentInfo";
import CopyButton from "./CopyButton";

/**
 * The code behind the selection, read from the project by the dev server:
 * the component that contains the element, with the element's own lines
 * marked. Loaded on demand, so it costs the overlay nothing until a
 * selection has source.
 */

// A small JSX/TS colouring: enough to read, not a parser.
const TOKEN =
  /(\/\/.*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(<\/?[A-Za-z][\w.]*|\/?>)|\b(import|export|default|from|function|return|const|let|var|if|else|for|while|type|interface|extends|new|async|await|true|false|null|undefined|as)\b|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w-]*)(?==)/g;

const COLORS = [
  "text-white/45 italic",
  "text-white/65",
  "text-white",
  "font-semibold text-white",
  "text-white/80",
  "text-white/55",
];

function colour(line: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    const index = m.index ?? 0;
    if (index > last) out.push(line.slice(last, index));
    const group = m.slice(1).findIndex((g) => g !== undefined);
    out.push(
      <span key={index} className={COLORS[group]}>
        {m[0]}
      </span>,
    );
    last = index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

type State =
  { status: "loading" } | { status: "error"; error: string } | { status: "ready"; view: Extract<SourceView, { ok: true }> };

export default function CodeView({ source, onEdit }: { source: SourceLocation; onEdit?: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const marked = useRef<HTMLDivElement | null>(null);
  const endpoint = runtimeConfig().sourceEndpoint;
  // Read it again when a change was written or undone.
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const again = () => setVersion((v) => v + 1);
    window.addEventListener("pe:written", again);
    return () => window.removeEventListener("pe:written", again);
  }, []);

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file: source.file, line: source.line, column: source.column }),
      signal: controller.signal,
    })
      .then((r) => r.json() as Promise<SourceView>)
      .then((view) => setState(view.ok ? { status: "ready", view } : { status: "error", error: view.error }))
      .catch((err) => {
        if (!controller.signal.aborted) setState({ status: "error", error: `Couldn't load the code: ${String(err)}` });
      });
    return () => controller.abort();
  }, [endpoint, source.file, source.line, source.column, version]);

  useEffect(() => {
    if (state.status !== "ready") return;
    const row = marked.current;
    const box = row?.closest("[data-code-scroll]");
    if (row && box) box.scrollTop = Math.max(0, row.offsetTop - 24);
  }, [state]);

  if (!endpoint) return null;
  if (state.status === "loading") return <p className="text-xs text-white/50">Loading code…</p>;
  if (state.status === "error") return <p className="text-xs text-white/50">{state.error}</p>;

  const { view } = state;
  const inElement = (n: number) => !!view.element && n >= view.element.start && n <= view.element.end;
  const width = String(view.start + view.lines.length).length;

  return (
    <figure aria-label={`Code of ${source.component}`} className="overflow-hidden rounded-md border border-white/10 bg-black/40">
      <figcaption className="flex items-center justify-between gap-2 border-b border-white/10 px-2 py-1 font-mono text-[10px] text-white/50">
        <span className="min-w-0 flex-1 truncate">{view.file}</span>
        <span className="shrink-0">
          {view.element ? `lines ${view.element.start}–${view.element.end}` : `line ${source.line}`}
          {view.partial ? " · excerpt" : ""}
        </span>
        <CopyButton label="Copy code" text={() => view.lines.join("\n")} />
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-white px-1.5 py-0.5 font-sans text-[11px] font-semibold text-black hover:bg-neutral-200"
          >
            <Pencil size={11} /> Edit
          </button>
        )}
      </figcaption>
      <div
        data-code-scroll
        tabIndex={0}
        role="group"
        aria-label="Code"
        onDoubleClick={onEdit}
        className="relative max-h-72 overflow-auto [scrollbar-color:#ffffff40_transparent] py-1 font-mono text-[11px] leading-[1.55] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white"
      >
        {view.lines.map((text, i) => {
          const n = view.start + i;
          const on = inElement(n);
          const first = on && n === view.element?.start;
          return (
            <div
              key={n}
              ref={first ? marked : undefined}
              data-marked={on || undefined}
              className={`flex w-max min-w-full pr-3 ${on ? "border-l-2 border-white bg-white/10" : "border-l-2 border-transparent"}`}
            >
              <span
                className="sticky left-0 shrink-0 select-none bg-neutral-950 px-2 text-right text-white/55"
                style={{ width: `${width + 2}ch` }}
              >
                {n}
              </span>
              <code className="whitespace-pre text-white/85">{colour(text)}</code>
            </div>
          );
        })}
      </div>
    </figure>
  );
}
