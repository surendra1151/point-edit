import { useCallback, useEffect, useRef, useState } from "react";
import { setDiagnostics } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { Text, type ChangeSet } from "@codemirror/state";
import { ArrowLeft, Braces, FileCode2, Loader2, Maximize2, Minimize2, RotateCcw, TriangleAlert, X } from "lucide-react";
import type { EditOpened, LineRange } from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../config";
import { fileName, queryTagged } from "../inspect/componentInfo";
import {
  changeBetween,
  createState,
  diagnosticsOf,
  editsSinceSave,
  elementMark,
  markElement,
  problemsOf,
  resetEdits,
  shown,
  showOnly,
  type Problem,
} from "./codeMirror";
import { ask, editorWidth, keepUnsaved, pageBroke, unsavedEdit, type EditTarget } from "./editing";
import CopyButton from "./CopyButton";
import { forgetWrite, rememberWrite, UNDONE_EVENT, type UndoneDetail } from "./undoStack";

/**
 * Edits the selected component's code (or its whole file) in the page. Save
 * runs the same checks as any code change, then writes the file and the page
 * updates. The text is never lost: it survives a reload, a failed save and a
 * file that changed underneath it. Loaded the first time you press Edit.
 */

type Props = {
  /** What is selected on the page. Another element of this file moves the editor there; another file opens, unless there are unsaved edits. */
  target: EditTarget;
  onClose: () => void;
  /** A file was written: the page or the draft's preview is about to update. */
  onSaved: (file: string) => void;
};

type Opened = Pick<EditOpened, "file" | "revision" | "component" | "element" | "draft">;

type Status =
  | { is: "idle" }
  | { is: "saving" }
  | { is: "saved"; applyId?: string; ignored: number }
  | { is: "undone" }
  | { is: "problems"; message: string; problems: Problem[]; canForce: boolean }
  | { is: "conflict"; code: string; revision: string }
  | { is: "error"; message: string };

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const quiet = "rounded px-2 py-1 text-[11px] font-semibold hover:bg-white/10";
const solid = "rounded bg-white px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-neutral-200 disabled:opacity-40";

/** A quiet square icon button for the header. */
const icon =
  "grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";

export default function CodeEditor({ target, onClose, onSaved }: Props) {
  const holder = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const base = useRef<Text>(Text.empty);
  const opened = useRef<Opened | null>(null);
  const [file, setFile] = useState<Opened | null>(null);
  const [whole, setWhole] = useState(false);
  // The whole screen, for a while: it always opens in the side panel.
  const [full, setFull] = useState(false);
  const lastEsc = useRef(0);
  const wholeRef = useRef(whole);
  wholeRef.current = whole;
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [status, setStatus] = useState<Status>({ is: "idle" });
  const statusRef = useRef(status);
  statusRef.current = status;
  const [closing, setClosing] = useState(false);
  const targetRef = useRef(target);
  targetRef.current = target;

  /** Keep the text for this tab while it differs from the file, with a note to show if the page reloads. */
  const stash = useCallback((note?: string) => {
    const v = view.current;
    const now = opened.current;
    if (!v || !now) return;
    const at = targetRef.current.file === now.file ? targetRef.current : { ...targetRef.current, file: now.file };
    keepUnsaved({ ...at, code: v.state.doc.toString(), revision: now.revision, whole: wholeRef.current, note });
  }, []);
  const setDirtyNow = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
  }, []);

  const onDocChange = useCallback(() => {
    const v = view.current;
    if (!v) return;
    const changed = !v.state.doc.eq(base.current);
    setDirtyNow(changed);
    if (changed) stash();
    else keepUnsaved(null);
    if (statusRef.current.is === "saved" || statusRef.current.is === "undone") setStatus({ is: "idle" });
  }, [stash, setDirtyNow]);

  /** Show the component or the whole file, with the element's lines marked and in view. Lines are the saved file's. */
  const reveal = useCallback((at: { component?: LineRange; element?: LineRange }, showWhole: boolean) => {
    const v = view.current;
    if (!v) return;
    const edits = v.state.field(editsSinceSave);
    const saved = (lines?: LineRange) => {
      if (!lines || lines.start > base.current.lines) return null;
      const from = base.current.line(lines.start).from;
      const to = base.current.line(Math.min(lines.end, base.current.lines)).to;
      return { from: edits.mapPos(from, -1), to: edits.mapPos(to, 1) };
    };
    const part = saved(at.component);
    const element = saved(at.element);
    // The same element after a save only has a new line number: leave the cursor and scroll alone.
    const same = !!element && v.state.field(elementMark)?.from === element.from && v.hasFocus;
    v.dispatch({ effects: [showOnly.of(showWhole ? null : part), markElement.of(element)] });
    if (same) return;
    const to = element ?? part;
    if (to)
      v.dispatch({ selection: { anchor: to.from }, effects: EditorView.scrollIntoView(to.from, { y: "start", yMargin: 48 }) });
  }, []);

  /** Put a file's text in the editor. */
  const load = useCallback(
    (from: EditOpened, text = from.code, showWhole = false) => {
      base.current = Text.of(from.code.split("\n"));
      opened.current = from;
      const v = view.current;
      if (!v) return;
      v.setState(createState(from.code, from.draft?.file ?? from.file, onDocChange));
      // Restored edits go in as one change, so undo brings the saved file back.
      wholeRef.current = showWhole || !from.component;
      if (text !== from.code) v.dispatch({ changes: changeBetween(from.code, text), filter: false });
      setFile(from);
      setWhole(wholeRef.current);
      setDirtyNow(text !== from.code);
      setStatus({ is: "idle" });
      setClosing(false);
    },
    [onDocChange, setDirtyNow],
  );

  useEffect(() => {
    const v = new EditorView({ parent: holder.current! });
    view.current = v;
    return () => {
      view.current = null;
      v.destroy();
    };
  }, []);

  // Open the target; or, with edits from before a reload, put them back first.
  const { file: path, line, column, component } = target;
  useEffect(() => {
    let stale = false;
    void (async () => {
      const kept = opened.current ? null : unsavedEdit();
      const at = kept ?? { file: path, line, column };
      const now = opened.current;
      // Unsaved edits stay on screen; the bar offers the other file.
      if (now && now.file !== at.file && dirtyRef.current) return;
      const result = await ask({ action: "open", file: at.file, line: at.line, column: at.column });
      if (stale || !view.current) return;
      if (!result.ok || result.action !== "open") {
        setStatus({ is: "error", message: result.ok ? "The dev server gave an unexpected answer." : result.error });
        return;
      }
      if (kept?.code === result.code) keepUnsaved(null);
      else if (kept) {
        // Where the element is in the restored text isn't known line by line, so show the file whole.
        load({ ...result, revision: kept.revision }, kept.code, true);
        if (kept.revision !== result.revision) setStatus({ is: "conflict", code: result.code, revision: result.revision });
        else if (kept.note) setStatus({ is: "error", message: kept.note });
        return;
      }
      const here = opened.current?.file === result.file ? opened.current : null;
      if (here?.revision === result.revision) {
        // Same file: move to the other element, keeping the text and its undo history.
        opened.current = { ...here, component: result.component, element: result.element };
        setFile(opened.current);
        reveal(result, wholeRef.current || !result.component);
      } else if (!here || (!dirtyRef.current && statusRef.current.is !== "saving")) {
        const showWhole = !!here && wholeRef.current;
        load(result, result.code, showWhole);
        reveal(result, showWhole || !result.component);
      }
    })();
    return () => {
      stale = true;
    };
  }, [path, line, column, load, reveal]);

  // Written elsewhere (a drag, an AI change, your editor): show it, unless there are edits here. Saving then asks.
  useEffect(() => {
    const again = async () => {
      const now = opened.current;
      if (!now || dirtyRef.current || statusRef.current.is === "saving") return;
      const at = targetRef.current.file === now.file ? targetRef.current : null;
      const result = await ask({ action: "open", file: now.file, line: at?.line, column: at?.column });
      if (!result.ok || result.action !== "open" || opened.current !== now || dirtyRef.current) return;
      if (result.revision === now.revision) return;
      load(result, result.code, wholeRef.current);
      reveal(result, wholeRef.current || !result.component);
    };
    const onFocus = () => void again();
    window.addEventListener("pe:written", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("pe:written", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [load, reveal]);

  const save = useCallback(
    async (force = false, over?: string) => {
      const v = view.current;
      const now = opened.current;
      if (!v || !now || statusRef.current.is === "saving") return;
      if (!dirtyRef.current && !over) return;
      const doc = v.state.doc;
      const hadPage = queryTagged().length > 0;
      setStatus({ is: "saving" });
      // From here on count what's typed while this runs: if it saves, that's all that's unsaved.
      const edits = v.state.field(editsSinceSave);
      v.dispatch({ effects: resetEdits.of(null) });
      const countAgain = () => {
        const since: ChangeSet = v.state.field(editsSinceSave);
        v.dispatch({ effects: resetEdits.of(edits.compose(since)) });
      };
      const result = await ask({ action: "save", file: now.file, revision: over ?? now.revision, code: doc.toString(), force });
      if (!view.current) return;
      if (!result.ok) {
        countAgain();
        if (result.reason === "conflict") setStatus({ is: "conflict", code: result.code, revision: result.revision });
        else if (result.reason === "checks") {
          const problems = problemsOf(result.checks);
          // Marked on their lines only if nothing was typed while the checks ran.
          if (v.state.doc.eq(doc))
            v.dispatch(setDiagnostics(v.state, diagnosticsOf(v.state, problems, result.canForce ? "warning" : "error")));
          setStatus({ is: "problems", message: result.error, problems, canForce: result.canForce });
        } else {
          // Still in the file: Cmd/Ctrl+Z can take it back.
          if (result.applyId) rememberWrite({ applyId: result.applyId, what: `your edit to ${now.file.split("/").pop()}`, endpoint: runtimeConfig().editEndpoint ?? "" });
          setStatus({ is: "error", message: result.error });
        }
        return;
      }
      if (result.action !== "save") return;
      const before = base.current;
      const earlier = now.revision;
      const moved = (lines?: LineRange): LineRange | undefined =>
        lines && {
          start: doc.lineAt(edits.mapPos(before.line(lines.start).from, -1)).number,
          end: doc.lineAt(edits.mapPos(before.line(Math.min(lines.end, before.lines)).to, 1)).number,
        };
      const after: Opened = { ...now, revision: result.revision, component: moved(now.component), element: moved(now.element) };
      base.current = doc;
      opened.current = after;
      setFile(after);
      // Typed while saving: those edits are still unsaved, and start from what was just written.
      const typed = !v.state.doc.eq(doc);
      v.dispatch(setDiagnostics(v.state, []));
      setDirtyNow(typed);
      const problems = problemsOf(result.checks);
      setStatus({ is: "saved", applyId: result.applyId, ignored: problems.length });
      if (result.applyId) rememberWrite({ applyId: result.applyId, what: `your edit to ${now.file.split("/").pop()}`, endpoint: runtimeConfig().editEndpoint ?? "" });
      onSaved(now.file);
      if (now.draft || !result.applyId) {
        if (typed) stash();
        else keepUnsaved(null);
        return;
      }

      // If the app crashes it takes this editor with it, so the text stays kept until the page is known to work.
      opened.current = now;
      stash("The last save broke the page, so it was undone. Your code is still here.");
      opened.current = after;
      const broke = await pageBroke(hadPage);
      if (!broke) {
        if (view.current && dirtyRef.current) stash();
        else if (unsavedEdit()?.revision === earlier) keepUnsaved(null);
        return;
      }
      const undone = await ask({ action: "undo", applyId: result.applyId });
      if (undone.ok || !("again" in undone && undone.again)) forgetWrite(result.applyId);
      window.dispatchEvent(new Event("pe:written"));
      if (!view.current) return;
      if (undone.ok) {
        base.current = before;
        countAgain();
        opened.current = now;
        setFile(now);
        setDirtyNow(true);
        stash();
      }
      setStatus({
        is: "error",
        message: undone.ok
          ? `After saving, ${broke}, so the file was put back. Your code is still here.`
          : `After saving, ${broke}, and it couldn't be undone: ${undone.error}`,
      });
    },
    [onSaved, setDirtyNow, stash],
  );

  /** `done`: already undone elsewhere (Cmd/Ctrl+Z), so only show the file again. */
  const undo = async (applyId: string, done = false) => {
    const now = opened.current;
    if (!now) return;
    if (!done) {
      const result = await ask({ action: "undo", applyId });
      if (result.ok || !("again" in result && result.again)) forgetWrite(applyId);
      if (!result.ok) return setStatus({ is: "error", message: result.error });
    }
    onSaved(now.file);
    const again = await ask({ action: "open", file: now.file, line: target.line, column: target.column });
    if (!again.ok || again.action !== "open") return;
    load(again, again.code, whole);
    reveal(again, whole || !again.component);
    setStatus({ is: "undone" });
  };

  const undoRef = useRef(undo);
  undoRef.current = undo;
  const savedId = status.is === "saved" ? status.applyId : undefined;
  useEffect(() => {
    if (!savedId) return;
    const onUndone = (e: Event) => {
      if ((e as CustomEvent<UndoneDetail>).detail.applyId === savedId) void undoRef.current(savedId, true);
    };
    window.addEventListener(UNDONE_EVENT, onUndone);
    return () => window.removeEventListener(UNDONE_EVENT, onUndone);
  }, [savedId]);

  /** Drop the edits and show the file as it is. */
  const discard = async (then?: "close") => {
    keepUnsaved(null);
    setDirtyNow(false);
    if (then) return onClose();
    const now = targetRef.current;
    const result = await ask({ action: "open", file: now.file, line: now.line, column: now.column });
    if (!result.ok || result.action !== "open") return;
    load(result);
    reveal(result, !result.component);
  };

  // Cmd/Ctrl+S saves from anywhere while the editor is open, instead of the browser saving the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      e.stopPropagation();
      void save();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [save]);

  const show = (next: boolean) => {
    setWhole(next);
    wholeRef.current = next;
    if (file) reveal(file, next);
    if (dirtyRef.current) stash();
    view.current?.focus();
  };

  const goTo = (problem: Problem) => {
    const v = view.current;
    if (!v || !problem.line) return;
    const line = v.state.doc.line(Math.min(problem.line, v.state.doc.lines));
    const part = v.state.field(shown);
    if (part && (line.from < part.from || line.to > part.to)) {
      setWhole(true);
      v.dispatch({ effects: showOnly.of(null) });
    }
    const at = Math.min(line.to, line.from + (problem.column ? problem.column - 1 : 0));
    v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
    v.focus();
  };

  const elsewhere = dirty && file && file.file !== path;
  const label = file?.draft ? file.draft.file : (file?.file ?? path);

  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      role="dialog"
      aria-label="Code editor"
      className={`fixed flex flex-col overflow-hidden bg-neutral-950/95 text-white backdrop-blur-xl ${
        full
          ? "inset-0"
          : "right-4 top-4 bottom-32 max-w-[calc(100vw-2rem)] rounded-2xl shadow-[0_24px_64px_-16px_rgba(0,0,0,0.7)] ring-1 ring-white/10"
      }`}
      // Full screen sits above the rest of Dev Mode, command bar included.
      style={{ zIndex: POINT_EDIT.zIndex + (full ? 3 : 1), width: full ? undefined : `var(--pe-right, ${editorWidth()}px)` }}
      // Esc back to the side panel. In the code, Esc first lets Tab leave the text (as always), so it takes two.
      onKeyDown={(e) => {
        if (!full || e.key !== "Escape") return;
        const now = Date.now();
        const twice = now - lastEsc.current < 1500;
        lastEsc.current = now;
        if (view.current?.hasFocus && !twice) return;
        e.stopPropagation();
        setFull(false);
      }}
    >
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-white/[0.06] px-2">
        {/* Back to the inspector this was opened from, with the same selection. Unsaved edits ask first. */}
        <button
          type="button"
          onClick={() => (dirty ? setClosing(true) : onClose())}
          aria-label="Back to inspector"
          title="Back to the inspector"
          className={icon}
        >
          <ArrowLeft size={16} />
        </button>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="flex items-center gap-1.5 truncate text-[13px] font-semibold tracking-tight">
            <span className="truncate">{file?.draft?.name ?? fileName(label).replace(/\.[jt]sx$/, "")}</span>
            {file?.draft && (
              <span className="shrink-0 rounded-full bg-white/15 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-white">
                Draft
              </span>
            )}
            {dirty && (
              <span role="img" aria-label="Unsaved" title="Unsaved changes" className="h-1.5 w-1.5 shrink-0 rounded-full bg-white" />
            )}
          </p>
          <p className="truncate font-mono text-[10.5px] text-white/55" title={label}>
            {label}
          </p>
        </div>
        <div
          role="radiogroup"
          aria-label="How much to show"
          className="flex shrink-0 items-center rounded-lg bg-white/[0.06] p-0.5 ring-1 ring-inset ring-white/[0.06]"
        >
          {(
            [
              [false, "Component", Braces],
              [true, "Whole file", FileCode2],
            ] as const
          ).map(([value, name, Icon]) => (
            <button
              key={name}
              type="button"
              role="radio"
              aria-label={name}
              title={value ? "Show the whole file" : "Show only this component"}
              aria-checked={whole === value}
              disabled={!value && !file?.component}
              onClick={() => show(value)}
              className={`grid h-6 w-7 place-items-center rounded-md transition-colors disabled:opacity-30 ${
                whole === value ? "bg-white/15 text-white shadow-sm" : "text-white/50 hover:text-white"
              }`}
            >
              <Icon size={14} />
            </button>
          ))}
        </div>
        <span aria-hidden className="mx-0.5 h-5 w-px bg-white/10" />
        {/* What's shown, with edits not saved yet. */}
        <CopyButton
          label={whole ? "Copy file" : "Copy component"}
          size={14}
          className={icon}
          text={() => {
            const state = view.current?.state;
            const part = state?.field(shown);
            return state?.sliceDoc(part?.from, part?.to) ?? "";
          }}
        />
        <button
          type="button"
          aria-pressed={full}
          aria-label={full ? "Exit full screen" : "Full screen"}
          title={full ? "Exit full screen (Esc)" : "Full screen"}
          onClick={() => setFull(!full)}
          className={full ? `${icon} bg-white/15 text-white hover:bg-white/25 hover:text-white/80` : icon}
        >
          {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
        <button
          type="button"
          onClick={() => (dirty ? setClosing(true) : onClose())}
          aria-label="Close editor"
          title="Close"
          className={icon}
        >
          <X size={16} />
        </button>
      </header>

      {elsewhere && (
        <p className="flex items-center gap-2 bg-white/10 px-3 py-1.5 text-[11px] text-white/80">
          <span className="flex-1">
            You selected {component} in {fileName(path)}. Save or discard these edits to open it.
          </span>
          <button type="button" className={quiet} onClick={() => void discard()}>
            Discard and open
          </button>
        </p>
      )}

      <div ref={holder} className="min-h-0 flex-1 overflow-hidden" />

      <footer className="border-t border-white/[0.06] px-3 py-2 text-xs" aria-live="polite">
        {closing ? (
          <div className="flex items-center gap-2">
            <span className="flex-1">Close without saving?</span>
            <button type="button" className={quiet} onClick={() => setClosing(false)}>
              Keep editing
            </button>
            <button type="button" className={`${quiet} text-red-300`} onClick={() => void discard("close")}>
              Discard edits
            </button>
          </div>
        ) : status.is === "conflict" ? (
          <div className="flex flex-wrap items-center gap-2">
            <TriangleAlert size={14} className="text-white" />
            <span className="min-w-40 flex-1">This file changed since you opened it. Saving yours replaces that change.</span>
            <button type="button" className={quiet} onClick={() => void discard()}>
              Load the new one
            </button>
            <button type="button" className={quiet} onClick={() => void save(false, status.revision)}>
              Save mine
            </button>
          </div>
        ) : (
          <>
            {status.is === "problems" && (
              <ul aria-label="Problems" className="mb-2 max-h-32 space-y-1 overflow-auto [scrollbar-color:#ffffff40_transparent]">
                {status.problems.map((p, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => goTo(p)}
                      disabled={!p.line}
                      className="flex w-full gap-2 rounded px-1 py-0.5 text-left text-[11px] hover:bg-white/10 disabled:hover:bg-transparent"
                    >
                      <span className={`shrink-0 font-semibold ${status.canForce ? "text-amber-300" : "text-red-300"}`}>
                        {p.check}
                      </span>
                      <span className="min-w-0 flex-1 text-white/80">{p.message}</span>
                      {p.line && <span className="shrink-0 text-white/55">line {p.line}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-white/60">
                {status.is === "saving" && (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 size={12} className="animate-spin" /> Checking and saving…
                  </span>
                )}
                {status.is === "saved" && (
                  <span className="text-white">
                    ✓ Saved{status.ignored ? ` with ${status.ignored} ${status.ignored === 1 ? "problem" : "problems"}` : ""}
                  </span>
                )}
                {status.is === "undone" && "Undone. The file is as it was before that save."}
                {status.is === "error" && <span className="text-red-300">{status.message}</span>}
                {status.is === "problems" && (
                  <span className={status.canForce ? "text-amber-200" : "text-red-300"}>{status.message}</span>
                )}
                {status.is === "idle" && (dirty
                    ? "Checks run when you save."
                    : full
                      ? "Type to edit. Esc twice exits full screen."
                      : "Type to edit. Esc, then Tab leaves the editor.")}
              </span>
              {status.is === "saved" && status.applyId && !dirty && (
                <button
                  type="button"
                  className={`${quiet} inline-flex items-center gap-1`}
                  onClick={() => void undo(status.applyId!)}
                >
                  <RotateCcw size={12} /> Undo save
                </button>
              )}
              {status.is === "problems" && status.canForce && (
                <button type="button" className={quiet} onClick={() => void save(true)}>
                  Save anyway
                </button>
              )}
              <button type="button" className={solid} disabled={!dirty || status.is === "saving"} onClick={() => void save()}>
                Save <kbd className="ml-1 font-mono text-[10px] opacity-60">{isMac ? "⌘S" : "Ctrl+S"}</kbd>
              </button>
            </div>
          </>
        )}
      </footer>
    </aside>
  );
}
