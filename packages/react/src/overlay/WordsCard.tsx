import { useMemo, useState } from "react";
import { Languages } from "lucide-react";
import { placeholderIssue, typedInto, type WordsChange, type WordsEntry, type WordsFound } from "@point-edit/core";
import { runtimeConfig } from "../config";
import { askWords } from "../patch/words";
import { Dialog, dialogButton } from "./compose/Dialog";
import { rememberWrite } from "./undoStack";

/** Words typed over on the page that a language file holds. */
export type WordsJob = { found: WordsFound; typed: string };

type Props = WordsJob & {
  onClose: () => void;
  /** `text` is what the page's language now has. */
  onWritten: (message: string, text: string) => void;
};

const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
const nameOf = (e: WordsEntry) => e.language ?? e.file;

/**
 * Before a language file changes: which one, where else the text shows, and
 * the other languages, which stay as they are unless changed here.
 */
export default function WordsCard({ found, typed, onClose, onWritten }: Props) {
  const { entry, others } = found;
  const start = useMemo(() => typedInto(entry.value, found.shown, typed), [entry, found, typed]);
  const [text, setText] = useState("text" in start ? start.text : entry.value.trim());
  const [rest, setRest] = useState(() => others.map((o) => o.value));
  const [busy, setBusy] = useState<"translate" | "write" | null>(null);
  const [note, setNote] = useState("error" in start ? start.error : "");

  const squash = (t: string) => t.replace(/\s+/g, " ").trim();
  const changes: WordsChange[] = [entry, ...others].flatMap((e, i) => {
    const to = squash(i ? rest[i - 1] : text);
    return to === squash(e.value) ? [] : [{ file: e.file, table: e.table, path: e.path, from: e.value, to }];
  });
  const wrong = changes.map((c) => (c.to ? placeholderIssue(c.from, c.to) : "The text can't be empty.")).find(Boolean);
  const count = new Set(changes.map((c) => c.file)).size;

  const translate = async () => {
    setBusy("translate");
    setNote("");
    const r = await askWords<"translate">({
      action: "translate",
      key: found.key,
      from: { language: entry.language, was: entry.value, now: squash(text) },
      to: others.map((o) => ({ language: o.language, was: o.value })),
    });
    setBusy(null);
    if (!r.ok) return setNote(r.error);
    setRest((now) => now.map((t, i) => r.texts[i] ?? t));
    const left = others.filter((_, i) => !r.texts[i]).map(nameOf);
    setNote(`Translated by ${r.model}. Check it before you write.${left.length ? ` Not done: ${left.join(", ")}.` : ""}`);
  };

  const write = async () => {
    setBusy("write");
    const r = await askWords<"write">({ action: "write", changes });
    setBusy(null);
    if (!r.ok) return setNote(r.error);
    rememberWrite({ applyId: r.applyId, what: "change the text", endpoint: runtimeConfig().wordsEndpoint ?? "" });
    window.dispatchEvent(new Event("pe:written"));
    onWritten(`Changed the text in ${r.files.length === 1 ? r.files[0] : files(r.files.length)}.`, squash(text));
  };

  const field = "w-full resize-none rounded-md border border-white/15 bg-black/40 px-2 py-1.5 text-white outline-none [field-sizing:content] focus:border-white";
  return (
    <Dialog title={entry.language ? "Change this text in its language file" : "Change this text in its file"} border="border-white/15" onClose={onClose}>
      <div id="pe-dialog-text" className="mt-2 space-y-2 text-white/75">
        <label className="block space-y-1">
          <span className="flex flex-wrap justify-between gap-x-2">
            <span className="font-semibold text-white">{entry.language ?? "Shown now"}</span>
            <code className="break-all font-mono text-[11px] text-white">{entry.file}</code>
          </span>
          <span className="block text-white/60 line-through">{entry.value}</span>
          <textarea data-first="" aria-label={`${entry.language ?? "New"} text`} dir="auto" rows={1} value={text} disabled={busy !== null} onChange={(e) => setText(e.target.value)} className={field} />
        </label>
        {found.alsoIn.length > 0 && (
          <p className="rounded-md border border-amber-300/30 bg-amber-300/10 px-2 py-1.5 text-amber-100">
            It changes there too: <span className="break-words font-mono text-[11px]">{found.alsoIn.slice(0, 4).join(", ")}</span>
            {found.alsoIn.length > 4 && ` and ${found.alsoIn.length - 4} more`}
          </p>
        )}
        {others.length > 0 && (
          <fieldset className="space-y-1.5">
            <legend className="sr-only">Other languages</legend>
            <div className="flex items-center justify-between gap-2">
              <p>{others.length === 1 ? "The other language stays as it is, unless you change it here." : `The other ${others.length} languages stay as they are, unless you change them here.`}</p>
              {found.canTranslate && (
                <button type="button" disabled={busy !== null || !squash(text)} onClick={() => void translate()} className={`${dialogButton} inline-flex shrink-0 items-center gap-1.5 bg-white/10 hover:bg-white/20 disabled:opacity-50`}>
                  <Languages size={12} /> {busy === "translate" ? "Translating…" : "Translate with AI"}
                </button>
              )}
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto [scrollbar-color:#ffffff40_transparent]">
              {others.map((o, i) => (
                <label key={`${o.file} ${o.path.join(".")}`} className="grid grid-cols-[96px_1fr] items-start gap-2">
                  <span className={`pt-1.5 ${squash(rest[i]) === squash(o.value) ? "" : "font-semibold text-white"}`} title={o.file}>
                    {nameOf(o)}
                  </span>
                  <textarea dir="auto" rows={1} value={rest[i]} disabled={busy !== null} onChange={(e) => setRest((now) => now.map((t, j) => (j === i ? e.target.value : t)))} className={field} />
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {found.missing.length > 0 && <p>Not translated yet: {found.missing.join(", ")}.</p>}
        <p role="status" className="empty:hidden text-amber-100">{wrong ?? note}</p>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
          Cancel
        </button>
        <button type="button" disabled={busy !== null || !changes.length || Boolean(wrong)} onClick={() => void write()} className={`${dialogButton} bg-white text-black hover:bg-neutral-200 disabled:opacity-50`}>
          {busy === "write" ? "Writing…" : `Write to ${files(count || 1)}`}
        </button>
      </div>
    </Dialog>
  );
}
