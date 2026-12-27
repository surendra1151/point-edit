import { useEffect, useId, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Action, ComposeEnd, InReach, PartActions, PartEdit, PartSettings, SettingValue, ShownWhen } from "@point-edit/core";
import { ask } from "../editing";
import { looked, showOnly } from "./preview";
import { box, heading, Row, said, small } from "./SettingsPanel";

/**
 * What the selected part does, when it shows, and the values behind both.
 * What it writes is ordinary code, checked and saved like any other change.
 * It's tried on the live page: here a click selects.
 */

type Show = Extract<Action, { kind: "show" }>;
type Sure = { name: string; text: string };
type Props = {
  target: ComposeEnd;
  /** Where the component the part is in is used. */
  owner?: ComposeEnd;
  /** For a component's outer element: the element itself, for when the component has nothing to do on a click. */
  inside?: { target: ComposeEnd; owner: ComposeEnd };
  version: number;
  locked?: string;
  onEdit: (edit: PartEdit, what: string, done: string, inside: boolean, sure?: Sure) => void;
  onShow: (event: string, show: Show, name: string, target: ComposeEnd, owner?: ComposeEnd) => void;
};

export const button = "rounded-md bg-amber-400 px-2.5 py-1 text-xs font-semibold text-neutral-950 hover:bg-amber-300 disabled:opacity-40";
export const quiet = "rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/10";
export const add = "flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-xs text-white/80 hover:bg-white/10 disabled:opacity-40";
const EVENTS: Record<string, string> = { onClick: "When clicked", onChange: "When changed", onSubmit: "When submitted" };
/** `onChange`, `onCheckedChange`: something is typed, ticked or picked. */
const CHANGES = /^on(?:\w+)?Change$/;
const eventSaid = (event: string) => EVENTS[event] ?? `When ${said(event.slice(2)).toLowerCase()}`;
/** Ones an action can change, or a text can show. */
const simple = (v: InReach) => /^(?:boolean|number|text|choice)$/.test(v.kind);

export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-2">
      <label htmlFor={id} className="truncate text-xs text-white/70">
        {label}
      </label>
      <div className="min-w-0">{children(id)}</div>
    </div>
  );
}

export function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string; off?: boolean }[] }) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={box}>
          {!options.some((o) => o.value === value) && <option value={value}>Pick one</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.off}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** A value to type or pick, for something of this kind. Undefined while it isn't one yet. */
export function useValue(of: Pick<InReach, "kind" | "choices"> | undefined) {
  const [text, setText] = useState("");
  const kind = of?.kind;
  const value: SettingValue | undefined =
    kind === "boolean" ? text !== "off" : kind === "number" ? (text.trim() && Number.isFinite(Number(text)) ? Number(text) : undefined) : kind === "choice" ? of?.choices?.find((c) => String(c) === text) : text;
  const field = (label: string) =>
    kind === "boolean" ? (
      <Pick label={label} value={text === "off" ? "off" : "on"} onChange={setText} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />
    ) : kind === "choice" ? (
      <Pick label={label} value={text} onChange={setText} options={(of?.choices ?? []).map((c) => ({ value: String(c), label: String(c) }))} />
    ) : (
      <Field label={label}>{(id) => <input id={id} type={kind === "number" ? "number" : "text"} step="any" value={text} onChange={(e) => setText(e.target.value)} className={box} />}</Field>
    );
  return { value, field };
}

type Kind = Action["kind"];
const TYPED = "(what's typed)";

function NewAction({ found, onAdd, onShow, onClose }: { found: PartActions; onAdd: (event: string, action: Action, done: string) => void; onShow: (event: string, show: Show, name: string) => void; onClose: () => void }) {
  const [event, setEvent] = useState(found.events[0]);
  const [kind, setKind] = useState<Kind>(CHANGES.test(event) && found.values.some((v) => v.state && simple(v)) ? "typed" : "go");
  const [to, setTo] = useState("");
  const [newTab, setNewTab] = useState(false);
  const [how, setHow] = useState<Show["how"]>("toggle");
  const [part, setPart] = useState("");
  const [dialog, setDialog] = useState(false);
  const [name, setName] = useState("");
  const [change, setChange] = useState("set");
  const [runId, setRunId] = useState("");
  const [give, setGive] = useState("");
  const list = useId();

  const states = found.values.filter((v) => v.state && simple(v));
  const state = states.find((s) => s.name === name);
  const changes = [
    { value: "set", label: "Set it to" },
    ...(state?.kind === "boolean" ? [{ value: "flip", label: "Switch on or off" }] : []),
    ...(state?.kind === "number" ? [{ value: "add", label: "Add to it" }] : []),
  ];
  const does = changes.some((c) => c.value === change) ? change : "set";
  const set = useValue(does === "add" ? { kind: "number" } : state);
  const at = found.parts[Number(part || NaN)];
  const run = found.runs.find((r) => r.id === runId);
  const given = useValue({ kind: /number/.test(run?.needs ?? "") ? "number" : /boolean/.test(run?.needs ?? "") ? "boolean" : "text" });
  const outside = /^https?:/i.test(to.trim());

  let action: Action | undefined;
  if (kind === "go" && to.trim()) action = { kind, to: to.trim(), ...(newTab && outside && { newTab }) };
  if (kind === "show" && at && !(at.holds && how !== "close")) action = { kind, how, at: at.at, ...(dialog && how === "open" && !at.opens && !at.when && { dialog }) };
  if (kind === "typed" && state) action = { kind, state: name };
  if (kind === "set" && state) action = does === "flip" ? { kind: "flip", state: name } : set.value === undefined ? undefined : does === "add" ? { kind: "add", state: name, by: Number(set.value) } : { kind: "set", state: name, value: set.value };
  if (kind === "run" && run && !run.why) {
    if (!run.needs) action = { kind, run: run.id };
    else if (give === TYPED) action = given.value === undefined ? undefined : { kind, run: run.id, give: { value: given.value } };
    else if (give) action = { kind, run: run.id, give: { name: give } };
  }

  const kinds: { value: Kind; label: string; off?: boolean }[] = [
    { value: "go", label: "Go to a page or link" },
    { value: "show", label: "Open or close a part", off: !found.parts.length },
    { value: "set", label: states.length ? "Change a value" : "Change a value (add one below first)", off: !states.length },
    ...(CHANGES.test(event) ? [{ value: "typed" as const, label: states.length ? "Keep what's entered" : "Keep what's entered (add a value below first)", off: !states.length }] : []),
    { value: "run", label: found.runs.length ? "Run something the app has" : "Run something the app has (nothing here)", off: !found.runs.length },
  ];
  const stateField = <Pick label="Value" value={name} onChange={setName} options={states.map((s) => ({ value: s.name, label: said(s.name) }))} />;
  return (
    <form
      aria-label="New action"
      className="mt-2 space-y-1.5 rounded-lg bg-white/5 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!action) return;
        if (action.kind === "show") onShow(event, action, at.name);
        else onAdd(event, action, "Added the action");
        onClose();
      }}
    >
      {found.events.length > 1 && <Pick label="When" value={event} onChange={(e) => (setEvent(e), kind === "typed" && !CHANGES.test(e) && setKind("go"))} options={found.events.map((e) => ({ value: e, label: eventSaid(e) }))} />}
      <Pick label="Do" value={kind} onChange={(k) => setKind(k as Kind)} options={kinds} />
      {kind === "go" && (
        <>
          <Field label="Where">{(id) => <input id={id} list={list} value={to} placeholder="/page, https://… or #part" onChange={(e) => setTo(e.target.value)} className={box} />}</Field>
          <datalist id={list}>
            {found.pages.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {outside && (
            <label className="flex items-center gap-2 text-xs text-white/70">
              <input type="checkbox" checked={newTab} onChange={(e) => setNewTab(e.target.checked)} className="size-4 accent-amber-400" /> In a new tab
            </label>
          )}
        </>
      )}
      {kind === "show" && (
        <>
          <Pick label="Do what" value={how} onChange={(h) => setHow(h as Show["how"])} options={[{ value: "toggle", label: "Open or close it" }, { value: "open", label: "Open it" }, { value: "close", label: "Close it" }]} />
          <Pick
            label="Part"
            value={part}
            onChange={setPart}
            options={found.parts.map((p, i) => ({ value: String(i), label: `${"\u00a0".repeat(p.depth * 2)}${p.name}${p.outside ? " (outside)" : ""}`, off: p.holds && how !== "close" }))}
          />
          {how === "open" && at && !at.opens && !at.when && (
            <label className="flex items-center gap-2 text-xs text-white/70">
              <input type="checkbox" checked={dialog} onChange={(e) => setDialog(e.target.checked)} className="size-4 accent-amber-400" /> In a dialog over the page
            </label>
          )}
          {at && how !== "close" && !at.when && <p className="text-[11px] text-white/50">It will be hidden until it's opened. Under Values you can have it start open.</p>}
        </>
      )}
      {kind === "typed" && stateField}
      {kind === "set" && (
        <>
          {stateField}
          {state && changes.length > 1 && <Pick label="Change" value={does} onChange={setChange} options={changes} />}
          {state && does !== "flip" && set.field(does === "add" ? "Add" : "To")}
        </>
      )}
      {kind === "run" && (
        <>
          <Pick label="Function" value={runId} onChange={setRunId} options={found.runs.map((r) => ({ value: r.id, label: `${r.name}${r.from ? ` (${r.from})` : ""}` }))} />
          {run?.why && <p className="text-xs text-white/60">{run.why}</p>}
          {run?.needs && (
            <>
              <Pick label="Give it" value={give} onChange={setGive} options={[...[...found.values].sort((a, b) => Number(b.item ?? 0) - Number(a.item ?? 0)).map((v) => ({ value: v.name, label: v.item ? `${v.name} (this item)` : v.name })), { value: TYPED, label: "Something I type" }]} />
              {give === TYPED && given.field("Which")}
              <p className="font-mono text-[11px] text-white/50">{run.needs}</p>
            </>
          )}
        </>
      )}
      <div className="flex justify-end gap-1 pt-1">
        <button type="button" onClick={onClose} className={quiet}>
          Cancel
        </button>
        <button type="submit" disabled={!action} className={button}>
          Add
        </button>
      </div>
    </form>
  );
}

const TESTS: Record<ShownWhen["is"], string> = { on: "is on", off: "is off", equal: "is", not: "isn't", filled: "has something", empty: "is empty" };
const testsFor = (v: InReach): ShownWhen["is"][] =>
  v.kind === "boolean" ? ["on", "off"] : v.kind === "number" ? ["equal", "not"] : v.kind === "text" ? ["filled", "empty", "equal", "not"] : v.kind === "choice" ? ["equal", "not"] : ["filled", "empty"];

function When({ values, now, onSet, onClose }: { values: InReach[]; now?: ShownWhen; onSet: (when: ShownWhen) => void; onClose: () => void }) {
  const [name, setName] = useState(now?.name ?? "");
  const [is, setIs] = useState<ShownWhen["is"]>(now?.is ?? "on");
  const of = values.find((v) => v.name === name);
  const tests = of ? testsFor(of) : [];
  const test = tests.includes(is) ? is : tests[0];
  const other = useValue(of);
  const compares = test === "equal" || test === "not";
  return (
    <form
      aria-label="Show only when"
      className="mt-2 space-y-1.5 rounded-lg bg-white/5 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!of || (compares && other.value === undefined)) return;
        onSet({ name, is: test, ...(compares && { value: other.value }) });
        onClose();
      }}
    >
      <Pick label="When" value={name} onChange={setName} options={values.map((v) => ({ value: v.name, label: v.item ? `${v.name} (this item)` : v.name }))} />
      {of && <Pick label="Is" value={test} onChange={(t) => setIs(t as ShownWhen["is"])} options={tests.map((t) => ({ value: t, label: TESTS[t] }))} />}
      {of && compares && other.field("This")}
      <div className="flex justify-end gap-1 pt-1">
        <button type="button" onClick={onClose} className={quiet}>
          Cancel
        </button>
        <button type="submit" disabled={!of || (compares && other.value === undefined)} className={button}>
          Set
        </button>
      </div>
    </form>
  );
}

const STARTS: { value: string; label: string; start: SettingValue }[] = [
  { value: "boolean", label: "On or off", start: false },
  { value: "number", label: "A number", start: 0 },
  { value: "text", label: "Text", start: "" },
];
/** "Menu open" as menuOpen. */
const named = (words: string) => words.trim().replace(/[^\w ]/g, "").replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/^\w/, (c) => c.toLowerCase());

function NewValue({ onAdd, onClose }: { onAdd: (name: string, start: SettingValue) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState("boolean");
  return (
    <form
      aria-label="New value"
      className="mt-2 space-y-1.5 rounded-lg bg-white/5 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!named(name)) return;
        onAdd(named(name), STARTS.find((s) => s.value === kind)!.start);
        onClose();
      }}
    >
      <Field label="Name">{(id) => <input id={id} value={name} placeholder="Menu open" onChange={(e) => setName(e.target.value)} className={box} />}</Field>
      <Pick label="Kind" value={kind} onChange={setKind} options={STARTS} />
      <div className="flex justify-end gap-1 pt-1">
        <button type="button" onClick={onClose} className={quiet}>
          Cancel
        </button>
        <button type="submit" disabled={!named(name)} className={button}>
          Add
        </button>
      </div>
    </form>
  );
}

function UseValue({ target, values, onUse, onClose }: { target: ComposeEnd; values: InReach[]; onUse: (name: string, to: { text: true } | { setting: string }) => void; onClose: () => void }) {
  const [settings, setSettings] = useState<PartSettings["settings"]>([]);
  const [name, setName] = useState("");
  const [to, setTo] = useState("");
  // The form is there for one part only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void ask({ action: "settings", target }).then((r) => r.ok && r.action === "settings" && setSettings(r.settings)), []);
  const TEXT = " text";
  return (
    <form
      aria-label="Use a value"
      className="mt-2 space-y-1.5 rounded-lg bg-white/5 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name || !to) return;
        onUse(name, to === TEXT ? { text: true } : { setting: to });
        onClose();
      }}
    >
      <Pick label="Value" value={name} onChange={setName} options={values.map((v) => ({ value: v.name, label: v.item ? `${v.name} (this item)` : v.name }))} />
      <Pick label="As" value={to} onChange={setTo} options={[{ value: TEXT, label: "Its text" }, ...settings.map((s) => ({ value: s.name, label: said(s.name) }))]} />
      <div className="flex justify-end gap-1 pt-1">
        <button type="button" onClick={onClose} className={quiet}>
          Cancel
        </button>
        <button type="submit" disabled={!name || !to} className={button}>
          Use it
        </button>
      </div>
    </form>
  );
}

const section = "border-t border-white/10 px-4 py-3";

export default function ActionsPanel({ target, owner, inside, version, locked, onEdit, onShow }: Props) {
  const place = JSON.stringify([target, owner]);
  const [found, setFound] = useState<{ place: string; use: PartActions; inner?: PartActions } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ place: string; kind: "action" | "when" | "value" | "use" } | null>(null);
  useEffect(() => {
    let gone = false;
    const read = async (at: ComposeEnd, from?: ComposeEnd) => {
      const r = await ask({ action: "actions", target: at, owner: from });
      return r.ok ? (r.action === "actions" ? r : "Unexpected answer from the dev server.") : r.error;
    };
    void (async () => {
      const use = await read(target, owner);
      // A component that takes no click of its own: then it's what's in it that does something.
      const inner = inside && (typeof use === "string" || !use.events.length) ? await read(inside.target, inside.owner) : undefined;
      if (gone) return;
      const own = typeof inner === "object" && (typeof use === "string" || inner.events.length) ? inner : undefined;
      const main = typeof use === "string" ? own : use;
      setFound(main ? { place, use: main, ...(own && { inner: own }) } : null);
      setError(main ? null : (use as string));
    })();
    return () => void (gone = true);
    // `place` stands for the ends, which are new objects each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, version]);

  // What's looked at stays while its component is worked on, also after a change moved it.
  const [seen, setSeen] = useState<string | null>(looked.current?.when ?? null);
  const main = found?.place === place ? (found.inner ?? found.use) : null;
  const inFile = main && `${main.parts[0]?.at.file} ${main.component}`;
  const canSee = (main?.parts ?? []).filter((p) => p.when && p.preview && !p.outside);
  const see = (when: string | null) => {
    const part = when === null ? undefined : canSee.find((p) => p.when === when);
    looked.current = part && inFile ? { in: inFile, when: part.when! } : null;
    setSeen(part?.when ?? null);
    void showOnly(part ? { part, others: canSee.filter((p) => p !== part && p.preview!.hides.length > 0) } : null);
  };
  useEffect(() => {
    const was = looked.current;
    if (!was || !main) return;
    // It's the selected part itself: it's on the page as it should be.
    if (was.in === inFile && main.shown?.code.slice(0, 80) === was.when) return;
    see(was.in === inFile ? was.when : null);
    // Only when what's there was read anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found]);
  // The panel is made anew for each selected part. With none for a moment, nobody's looking any more.
  useEffect(() => {
    clearTimeout(looked.leaving);
    return () => {
      looked.leaving = setTimeout(() => {
        looked.current = null;
        void showOnly(null);
      }, 400);
    };
  }, []);

  if (error)
    return (
      <section aria-label="Actions" className={section}>
        <h3 className={heading}>Actions</h3>
        <p className="text-xs text-white/60">{error}</p>
      </section>
    );
  // What's read is for one part: another's would be shown for a moment.
  if (!found || found.place !== place) return null;
  const { use, inner } = found;
  const here = inner ?? use;
  const within = Boolean(inner);
  const at = within ? inside!.target : target;
  const from = within ? inside!.owner : owner;
  const off = Boolean(locked);
  const open = form?.place === place ? form.kind : null;
  const show = (kind: NonNullable<typeof form>["kind"]) => setForm({ place, kind });
  const close = () => setForm(null);
  const states = here.values.filter((v) => v.state);
  const usable = here.values.filter((v) => simple(v));
  const hidden = here.parts.filter((p) => p.when && !p.outside);
  const canShow = use.values;
  const itself = seen !== null && use.shown?.code.slice(0, 80) === seen;
  return (
    <>
      <section aria-label="Actions" className={section}>
        <h3 className={heading}>Actions</h3>
        {within && <p className="mb-2 text-[11px] text-white/50">Inside {here.component}: they change everywhere it's used.</p>}
        <ul className="space-y-1">
          {here.does.map((d, i) => (
            <li key={i} className="flex items-center gap-2 text-xs" title={d.code}>
              <span className="w-[96px] shrink-0 truncate text-white/60">{eventSaid(d.event)}</span>
              <span className="min-w-0 flex-1 truncate text-white">{d.text}</span>
              {d.index !== undefined && (
                <button
                  type="button"
                  aria-label={`Remove: ${d.text}`}
                  title="Remove this action"
                  disabled={off}
                  onClick={() => onEdit({ do: "unact", event: d.event, index: d.index! }, "remove an action", "Removed the action", within, { name: "this action", text: `This takes it out of the code: ${d.text}.` })}
                  className={small}
                >
                  <Trash2 size={12} />
                </button>
              )}
            </li>
          ))}
        </ul>
        {here.why ? (
          <p className="text-xs text-white/60">{here.why}</p>
        ) : !here.events.length ? (
          <p className="text-xs text-white/60">Nothing happens when this is clicked. Actions go on a button, a link, a field or a form.</p>
        ) : open === "action" ? (
          <NewAction
            found={here}
            onAdd={(event, action, done) => onEdit({ do: "act", event, action }, "add an action", done, within)}
            onShow={(event, what, name) => onShow(event, what, name, at, from)}
            onClose={close}
          />
        ) : (
          <button type="button" disabled={off} onClick={() => show("action")} className={`${add} mt-2`}>
            <Plus size={12} /> Add an action
          </button>
        )}
      </section>
      <section aria-label="Shows" className={section}>
        <h3 className={heading}>Shows</h3>
        <p className="text-xs text-white/80">
          {!use.shown ? "Always" : use.shown.when ? `Only when ${use.shown.when.name} ${TESTS[use.shown.when.is]}${use.shown.when.value === undefined ? "" : ` ${String(use.shown.when.value)}`}` : <>On a condition in code: <code className="font-mono text-[11px]">{use.shown.code}</code></>}
        </p>
        {open === "when" ? (
          <When values={canShow} now={use.shown?.when} onSet={(when) => onEdit({ do: "when", when }, "set when a part shows", `It shows only when ${when.name} ${TESTS[when.is]}${when.value === undefined ? "" : ` ${String(when.value)}`}`, false)} onClose={close} />
        ) : (
          <div className="mt-2 flex gap-1">
            {(!use.shown || use.shown.when) && (
              <button type="button" disabled={off || !canShow.length} title={canShow.length ? undefined : "Add a value first"} onClick={() => show("when")} className={add}>
                {use.shown ? "Change" : "Show only when…"}
              </button>
            )}
            {use.shown && use.shown.code !== "code" && (
              <button type="button" disabled={off} onClick={() => onEdit({ do: "when", when: null }, "always show a part", "It always shows now", false)} className={add}>
                Always show
              </button>
            )}
          </div>
        )}
        {(canSee.length > 0 || itself) && (
          <div className="mt-2">
            <Pick label="Preview" value={seen ?? ""} onChange={(when) => see(when || null)} options={[{ value: "", label: "The page as it is" }, ...(itself ? [{ value: seen!, label: "This part" }] : []), ...canSee.map((p) => ({ value: p.when!, label: p.name }))]} />
            {seen !== null && <p className="mt-1 text-[11px] text-white/50">Only shown here for now. Your code stays as it is.</p>}
          </div>
        )}
      </section>
      <section aria-label="Values" className={section}>
        <h3 className={heading}>Values in {here.component}</h3>
        {states.length > 0 && <p className="mb-1.5 text-[11px] text-white/50">What each one starts as:</p>}
        <div className="space-y-1.5">
          {states.map((v) => (
            <div key={v.name} className="flex items-center gap-1">
              <div className="min-w-0 flex-1" title={`${v.name}: what it starts as`}>
                <Row
                  setting={{ name: v.name, required: true, note: "what it starts as", ...(v.state!.start === undefined ? { kind: "code", code: v.state!.code } : { kind: v.kind === "boolean" ? "boolean" : v.kind === "number" ? "number" : "text", value: v.state!.start }) }}
                  disabled={off}
                  onChange={(value) => value !== null && onEdit({ do: "state", name: v.name, value }, `start ${v.name} differently`, `${v.name} starts as ${JSON.stringify(value)}`, within)}
                />
              </div>
              <button
                type="button"
                aria-label={`Delete ${v.name}`}
                title={v.state!.uses ? `Used in ${v.state!.uses} places. Take those away first.` : `Delete ${v.name}`}
                disabled={off || v.state!.uses > 0}
                onClick={() => onEdit({ do: "state", name: v.name, value: null }, `delete ${v.name}`, `Deleted ${v.name}`, within, { name: v.name, text: `This deletes the value from the code of ${here.component}. Nothing uses it.` })}
                className={small}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
        {!states.length && <p className="text-xs text-white/60">None yet. A value is something the page keeps in mind, such as whether a menu is open.</p>}
        {open === "value" ? (
          <NewValue onAdd={(name, value) => onEdit({ do: "state", name, value, add: true }, `add ${name}`, `Added ${name}`, within)} onClose={close} />
        ) : open === "use" ? (
          <UseValue
            key={place}
            target={at}
            values={usable}
            onUse={(name, to) => onEdit({ do: "bind", name, to }, `show ${name}`, "text" in to ? `Its text is ${name} now` : `${said(to.setting)} is ${name} now`, within)}
            onClose={close}
          />
        ) : (
          !here.why && (
            <div className="mt-2 flex flex-wrap gap-1">
              <button type="button" disabled={off} onClick={() => show("value")} className={add}>
                <Plus size={12} /> Add a value
              </button>
              {usable.length > 0 && (
                <button type="button" disabled={off} onClick={() => show("use")} className={add}>
                  Use one here
                </button>
              )}
            </div>
          )
        )}
        {hidden.length > 0 && (
          <>
            <h4 className="mb-1 mt-3 text-xs text-white/70">Shown only sometimes</h4>
            <ul className="space-y-1">
              {hidden.map((p) => (
                <li key={`${p.at.line}:${p.at.column}`} className="flex gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate text-white">{p.name}</span>
                  <code className="max-w-[50%] truncate font-mono text-[11px] text-white/60" title={p.when}>
                    {p.when}
                  </code>
                </li>
              ))}
            </ul>
          </>
        )}
        {locked && <p className="mt-2 text-xs text-white/60">{locked}</p>}
      </section>
    </>
  );
}
