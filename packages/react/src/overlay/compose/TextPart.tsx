import { heading, WordField } from "./SettingsPanel";

/** What the selected part says, to type over. */
export default function TextPart({ text, closed, locked, onChange }: { text: string; /** It can't be seen now: a dialog, an answer in an accordion. */ closed: boolean; locked?: string; onChange: (text: string) => void }) {
  return (
    <section aria-label="Text" className="border-t border-white/10 px-4 py-3">
      <h3 className={heading}>What it says</h3>
      <WordField text={text} label="Text" disabled={Boolean(locked)} onChange={onChange} />
      {closed && <p className="mt-1.5 text-[11px] text-white/55">It's closed now, so change its words here.</p>}
    </section>
  );
}
