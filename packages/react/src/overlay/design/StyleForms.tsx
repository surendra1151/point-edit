import { useState, type FormEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { STYLE_NAME, STYLE_NAME_RULE, type DesignChange, type DesignStyle, type StyleKind } from "@point-edit/core";
import { runtimeConfig } from "../../config";
import { Dialog, dialogButton } from "../compose/Dialog";
import { label, writtenAs } from "./items";

/** Small forms that say what to change. Each one ends in the review card, never in a write. */

export type OnChange = (change: DesignChange) => Promise<string | null>;

const field = "mt-1 w-full rounded-md border border-white/20 bg-neutral-900 px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-amber-300";
const EXAMPLE: Record<StyleKind, [name: string, value: string]> = {
  color: ["brand", "#4f46e5"],
  text: ["caption", "0.75rem"],
  weight: ["strong", "650"],
  font: ["heading", '"Inter", sans-serif'],
  spacing: ["card", "1.25rem"],
  radius: ["card", "0.75rem"],
};
const TITLE: Record<StyleKind, string> = { color: "color", text: "text size", weight: "font weight", font: "font", spacing: "spacing", radius: "corner" };

/** `#rrggbb` for the color picker, which knows nothing else. */
function toHex(color: string): string {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return "#000000";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  return `#${[...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

type FormProps = { go: string; danger?: boolean; ready?: boolean; change: () => DesignChange; onChange: OnChange; onCancel: () => void; children: ReactNode };

/** The fields, the reason when it can't be done, and the buttons. */
export function ChangeForm({ go, danger, ready = true, change, onChange, onCancel, children }: FormProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    const problem = await onChange(change());
    setBusy(false);
    setError(problem);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-3">
      {children}
      {error && (
        <p role="alert" className="break-words rounded-md border border-red-400/30 bg-red-500/10 px-2 py-1.5 text-red-100">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" data-first={danger ? "" : undefined} onClick={onCancel} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || !ready}
          className={`${dialogButton} inline-flex items-center gap-1.5 disabled:opacity-50 ${danger ? "bg-red-600 hover:bg-red-500" : "bg-amber-400 text-black hover:bg-amber-300"}`}
        >
          {busy && <Loader2 size={12} className="animate-spin" />} {go}
        </button>
      </div>
    </form>
  );
}

export function ValueField({ kind, value, onValue }: { kind: StyleKind; value: string; onValue: (value: string) => void }) {
  return (
    <label className="block text-white/75">
      Value
      <span className="flex items-center gap-2">
        <input value={value} onChange={(e) => onValue(e.target.value)} placeholder={EXAMPLE[kind][1]} spellCheck={false} className={field} />
        {kind === "color" && (
          <input
            type="color"
            aria-label="Pick a color"
            value={toHex(value || EXAMPLE.color[1])}
            onChange={(e) => onValue(e.target.value)}
            className="mt-1 h-8 w-10 shrink-0 cursor-pointer rounded border border-white/20 bg-transparent"
          />
        )}
      </span>
    </label>
  );
}

/** Named values live in a Tailwind theme. Without one there's nowhere to write them. */
export const hasTheme = () => runtimeConfig().tailwind !== false;
export const NO_THEME = "Named values are kept in a Tailwind theme, and this project doesn't have one. Change it where your app keeps its values.";
export const isName = (name: string) => STYLE_NAME.test(name.trim());

export function NameField({ kind, name, onName }: { kind: StyleKind; name: string; onName: (name: string) => void }) {
  const bad = Boolean(name.trim()) && !isName(name);
  return (
    <label className="block text-white/75">
      Name
      <input
        data-first=""
        value={name}
        onChange={(e) => onName(e.target.value)}
        placeholder={EXAMPLE[kind][0]}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={bad || undefined}
        className={field}
      />
      {bad ? (
        <span role="alert" className="mt-1 block text-[11px] text-red-200">
          {STYLE_NAME_RULE}
        </span>
      ) : (
        <span className="mt-1 block text-[11px] text-white/50">
          You'll write it as <code>{writtenAs({ kind, name: name || EXAMPLE[kind][0], from: "app" })}</code>.
        </span>
      )}
    </label>
  );
}

/** What can take a value's place: others with a name. One written out in the code (`[4px]`) has none to use. */
export const swapsFor = (styles: DesignStyle[], not: DesignStyle) =>
  hasTheme() ? styles.filter((s) => s.kind === not.kind && s.name !== not.name && s.from !== "code") : [];

/** The other values of the theme, closest use first. */
export function PickStyle({ text, styles, not, value, onValue }: { text: string; styles: DesignStyle[]; not: DesignStyle; value: string; onValue: (name: string) => void }) {
  const others = swapsFor(styles, not);
  if (!others.length)
    return <p className="text-amber-200">{hasTheme() ? `There's no other named ${TITLE[not.kind]} to use instead. Add one first.` : NO_THEME}</p>;
  const rank = (s: DesignStyle) => (s.name === not.like ? 2 : s.approved ? 1 : 0);
  others.sort((a, b) => rank(b) - rank(a) || b.count - a.count || a.name.localeCompare(b.name));
  return (
    <label className="block text-white/75">
      {text}
      <select data-first="" value={value} onChange={(e) => onValue(e.target.value)} className={field}>
        <option value="">Choose…</option>
        {others.map((s) => (
          <option key={s.name} value={s.name}>
            {label(s)}
            {s.px !== undefined && s.name !== "full" ? ` · ${s.px}px` : ""}
            {s.approved ? " · approved" : ""}
            {s.name === not.like ? " · nearly the same" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

export function NewStyle({ kind, onChange, onClose }: { kind: StyleKind; onChange: OnChange; onClose: () => void }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  return (
    <Dialog title={`New ${TITLE[kind]}`} border="border-white/20" onClose={onClose}>
      <p id="pe-dialog-text" className="mt-2 text-white/60">
        {hasTheme() ? "It goes into your app's Tailwind theme. You see the change before it's written." : NO_THEME}
      </p>
      <ChangeForm
        go="Review change"
        ready={hasTheme() && isName(name) && Boolean(value.trim())}
        change={() => ({ do: "create", kind, name: name.trim(), value })}
        onChange={onChange}
        onCancel={onClose}
      >
        <NameField kind={kind} name={name} onName={setName} />
        <ValueField kind={kind} value={value} onValue={setValue} />
      </ChangeForm>
    </Dialog>
  );
}
