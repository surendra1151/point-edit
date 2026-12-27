import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from "lucide-react";
import type { ComposeEnd, ListItem, PartSettings, Setting, SettingValue } from "@point-edit/core";
import { ask } from "../editing";

/**
 * What can be set on the selected part, without code: a component's settings
 * where it's used, a plain element's own, and the values of the list item it
 * shows. Each change is written at once, checked, and can be undone.
 */

type Props = {
  target: ComposeEnd;
  item?: ListItem;
  /** Goes up with every change, to read them again. */
  version: number;
  /** Why nothing here can be changed. */
  locked?: string;
  onSetting: (name: string, value: SettingValue | null, everywhere: boolean) => void;
  onField: (name: string, value: SettingValue | null) => void;
  /** For the item itself; null when only something in it is selected. */
  onItem: { step: (by: -1 | 1) => void; add: () => void; remove: () => void } | null;
};

export const box = "w-full min-w-0 rounded border border-white/15 bg-neutral-900 px-1.5 py-1 text-xs text-white disabled:opacity-50";
export const small = "rounded p-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-35";

/** `aria-label` as "Aria label", `maxItems` as "Max items". */
export const said = (name: string) => {
  const words = name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_:]+/g, " ").toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
};

function Typed({ id, setting, disabled, onChange }: { id: string; setting: Setting; disabled: boolean; onChange: (value: SettingValue | null) => void }) {
  const now = setting.value === undefined ? "" : String(setting.value);
  const [text, setText] = useState(now);
  const input = useRef<HTMLInputElement>(null);
  // Read again after each change, also one that was refused; never over what's being typed.
  useEffect(() => {
    const field = input.current;
    if ((field?.getRootNode() as Document | ShadowRoot | undefined)?.activeElement !== field) setText(now);
  }, [setting, now]);
  const list = useId();
  // Escape puts it back, and leaving the field then isn't a change.
  const dropped = useRef(false);
  const done = () => {
    if (dropped.current) return void (dropped.current = false);
    if (text === now) return;
    if (setting.kind === "number") {
      const n = Number(text);
      if (text.trim() && !Number.isFinite(n)) return setText(now);
      return onChange(text.trim() ? n : null);
    }
    // Emptied: back to the default, or no text at all where it can't be left out.
    onChange(text === "" && !setting.required ? null : text);
  };
  return (
    <>
      <input
        ref={input}
        id={id}
        type={setting.kind === "number" ? "number" : "text"}
        step="any"
        value={text}
        disabled={disabled}
        list={setting.choices ? list : undefined}
        placeholder={setting.default === undefined ? undefined : String(setting.default)}
        onChange={(e) => setText(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key !== "Escape") return;
          e.stopPropagation();
          dropped.current = true;
          setText(now);
          e.currentTarget.blur();
        }}
        className={box}
      />
      {setting.choices && (
        <datalist id={list}>
          {setting.choices.map((c) => (
            <option key={String(c)} value={String(c)} />
          ))}
        </datalist>
      )}
    </>
  );
}

export function Row({ setting, disabled, onChange: save }: { setting: Setting; disabled: boolean; onChange: (value: SettingValue | null) => void }) {
  const id = useId();
  const { kind, choices = [], required } = setting;
  // What was picked shows at once, until the code is read again.
  const [picked, setPicked] = useState<{ value: SettingValue | null; from: Setting } | null>(null);
  const value = picked?.from === setting ? (picked.value ?? undefined) : setting.value;
  const onChange = (next: SettingValue | null) => {
    setPicked({ value: next, from: setting });
    save(next);
  };
  const standard = setting.default === undefined ? "Not set" : `Default: ${String(setting.default)}`;
  let control: ReactNode;
  if (kind === "code")
    control = (
      <code id={id} title="Worked out in code, so it changes there" className="block truncate rounded bg-white/5 px-1.5 py-1 font-mono text-[11px] text-white/60">
        {setting.code}
      </code>
    );
  else if (kind === "boolean")
    control = (
      <input
        id={id}
        type="checkbox"
        disabled={disabled}
        checked={Boolean(value ?? setting.default ?? false)}
        // Off is how it is without it, unless its default is on.
        onChange={(e) => onChange(!e.target.checked && !setting.default && !required ? null : e.target.checked)}
        className="size-4 accent-amber-400"
      />
    );
  else if (kind === "choice")
    control = (
      <select
        id={id}
        disabled={disabled}
        value={value === undefined ? "" : String(choices.indexOf(value))}
        onChange={(e) => onChange(e.target.value === "" ? null : choices[Number(e.target.value)])}
        className={box}
      >
        {(!required || value === undefined) && <option value="">{standard}</option>}
        {choices.map((c, i) => (
          <option key={String(c)} value={i}>
            {String(c)}
          </option>
        ))}
      </select>
    );
  else control = <Typed id={id} setting={setting} disabled={disabled} onChange={onChange} />;
  return (
    <div className="grid grid-cols-[96px_1fr_22px] items-center gap-2">
      <label htmlFor={kind === "code" ? undefined : id} title={setting.note ? `${setting.name}: ${setting.note}` : setting.name} className="truncate text-xs text-white/70">
        {said(setting.name)}
      </label>
      <div className="min-w-0">{control}</div>
      {value !== undefined && !required && kind !== "code" && kind !== "boolean" ? (
        <button type="button" aria-label={`Clear ${setting.name}`} title={standard} disabled={disabled} onClick={() => onChange(null)} className={small}>
          <RotateCcw size={12} />
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

export const heading = "mb-2 text-[11px] font-semibold uppercase tracking-wider text-amber-300/80";

export default function SettingsPanel({ target, item, version, locked, onSetting, onField, onItem }: Props) {
  const [found, setFound] = useState<PartSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const place = JSON.stringify([target, item]);
  useEffect(() => {
    let gone = false;
    void ask({ action: "settings", target, item }).then((r) => {
      if (gone) return;
      if (r.ok && r.action === "settings") {
        setFound(r);
        setError(null);
      } else {
        setFound(null);
        setError(r.ok ? "Unexpected answer from the dev server." : r.error);
      }
    });
    return () => void (gone = true);
    // `place` stands for the target and item, which are new objects each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, version]);

  if (error)
    return (
      <section aria-label="Settings" className="border-t border-white/10 px-4 py-3">
        <h3 className={heading}>Settings</h3>
        <p className="text-xs text-white/60">{error}</p>
      </section>
    );
  if (!found) return null;
  const off = Boolean(locked);
  const { of, settings, places, item: made, why } = found;
  const component = !/^[a-z]/.test(of);
  if (!settings.length && !made && !why && !component) return null;
  return (
    <>
      {(made || why) && (
        <section aria-label="List item" className="border-t border-white/10 px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className={heading}>{made ? `Item ${made.index + 1} of ${made.count} in ${made.list}` : "List item"}</h3>
            {made && onItem && (
              <div className="-mt-1 flex">
                <button type="button" aria-label="Move item earlier" title="Earlier in the list" disabled={off || !made.index} onClick={() => onItem.step(-1)} className={small}>
                  <ArrowUp size={13} />
                </button>
                <button type="button" aria-label="Move item later" title="Later in the list" disabled={off || made.index === made.count - 1} onClick={() => onItem.step(1)} className={small}>
                  <ArrowDown size={13} />
                </button>
                <button type="button" aria-label="Add an item like it" title="Add an item like it" disabled={off} onClick={onItem.add} className={small}>
                  <Plus size={13} />
                </button>
                <button type="button" aria-label="Delete item" title="Delete it from the list" disabled={off} onClick={onItem.remove} className={small}>
                  <Trash2 size={13} />
                </button>
              </div>
            )}
          </div>
          {why && <p className="text-xs text-white/60">{why}</p>}
          <div className="space-y-1.5">
            {made?.fields.map((f) => (
              <Row key={f.name} setting={f} disabled={off} onChange={(v) => onField(f.name, v)} />
            ))}
          </div>
        </section>
      )}
      {(settings.length > 0 || component) && (
        <section aria-label="Settings" className="border-t border-white/10 px-4 py-3">
          <h3 className={heading}>{component ? `Settings of ${of}` : "Settings"}</h3>
          {component && places > 1 && settings.length > 0 && (
            <div role="radiogroup" aria-label="Where a setting changes" className="mb-2 flex rounded-md bg-white/5 p-0.5 text-[11px]">
              {[false, true].map((all) => (
                <button
                  key={String(all)}
                  type="button"
                  role="radio"
                  aria-checked={everywhere === all}
                  onClick={() => setEverywhere(all)}
                  className={`flex-1 rounded px-2 py-1 ${everywhere === all ? "bg-white/15 font-semibold text-white" : "text-white/55 hover:text-white"}`}
                >
                  {all ? `All ${places} places` : "Only this one"}
                </button>
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            {settings.map((s) => (
              <Row key={s.name} setting={s} disabled={off} onChange={(v) => onSetting(s.name, v, everywhere && places > 1)} />
            ))}
          </div>
          {!settings.length && <p className="text-xs text-white/60">{of} has nothing to set from here.</p>}
          {locked && <p className="mt-2 text-xs text-white/60">{locked}</p>}
        </section>
      )}
    </>
  );
}
