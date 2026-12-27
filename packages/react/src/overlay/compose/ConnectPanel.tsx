import { useEffect, useState } from "react";
import { Database, Send } from "lucide-react";
import { matchNames, type ComposeEnd, type DataChange, type DataField, type DataSlot, type DataSource, type DataView, type FieldRules, type FormChange, type FormField, type PartData, type PartForm } from "@point-edit/core";
import { ask } from "../editing";
import { add, button, Field, Pick, quiet, useValue } from "./ActionsPanel";
import { box, heading, said } from "./SettingsPanel";

/**
 * Joins a part to the app: a list or text to the data the app loads, a form
 * to the function that takes it. The change is looked at before it's saved.
 */

type Props = {
  target: ComposeEnd;
  version: number;
  locked?: string;
  /** It's a form, or has fields to make one of. */
  fields: boolean;
  onData: (change: DataChange, name: string) => void;
  onForm: (change: FormChange) => void;
};

const section = "border-t border-white/10 px-4 py-3";
const tick = "size-4 accent-amber-400";
const KINDS: Record<DataSource["kind"], string> = { here: "already here", hook: "hook or store", request: "request", value: "in the code" };
const VIEWS: Record<DataView, string> = { loading: "while it's loading", error: "when it fails", empty: "when there's nothing" };
/** A list and one thing are told apart by this in the same menu. */
const ONE = " one";
const AS_IS = " as is";
const slotName = (s: DataSlot) => (s.sample ? `${said(s.name)} “${s.sample.length > 18 ? `${s.sample.slice(0, 17)}…` : s.sample}”` : said(s.name));
const pathName = (f: DataField, item: string) => f.path.replace(/\./g, " › ") || item;

function Connect({ found, onConnect, onClose }: { found: PartData; onConnect: (change: DataChange, name: string) => void; onClose: () => void }) {
  const [id, setId] = useState("");
  const [as, setAs] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [give, setGive] = useState("");
  const [first, setFirst] = useState("");
  const [sort, setSort] = useState("");
  const [down, setDown] = useState(false);
  const [without, setWithout] = useState<DataView[]>([]);
  const source = found.sources.find((s) => s.id === id);
  const typed = useValue(source?.needs);
  const ways = source ? [...source.lists.map((l) => ({ value: l.path, label: `Repeat it for each of ${l.path.replace(/\./g, " › ") || source.name}` })), ...(found.slots.length && source.values.length ? [{ value: ONE, label: "Show one thing, once" }] : [])] : [];
  const way = ways.some((w) => w.value === as) ? as : ways[0]?.value;
  const list = way === ONE ? undefined : source?.lists.find((l) => l.path === way);
  const slots = list ? (found.item?.slots ?? []) : found.slots;
  const fields = list ? list.fields : (source?.values ?? []);
  const fits = list ? list.fits : (source?.fits ?? {});
  // What was picked for one source says nothing about another.
  const key = (slot: string) => `${id} ${way} ${slot}`;
  const fills = (slot: DataSlot) => picked[key(slot.id)] ?? fits[slot.id] ?? AS_IS;
  const chosen = Object.fromEntries(slots.flatMap((s) => (fills(s) === AS_IS ? [] : [[s.id, fills(s)]])));
  const views = (source?.views ?? []).filter((v) => list || v !== "empty");
  const given = !source?.needs ? undefined : give && give !== "typed" ? { name: give } : typed.value === undefined || typed.value === "" ? undefined : { value: typed.value };
  const missing = slots.some((s) => s.needed && fills(s) === AS_IS);
  const ready = source && !source.why && way !== undefined && Object.keys(chosen).length > 0 && !missing && (!source.needs || given);
  return (
    <form
      aria-label="Connect data"
      className="mt-2 space-y-1.5 rounded-lg bg-white/5 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const most = Number(first);
        onConnect(
          {
            source: source.id,
            ...(given && { give: given }),
            ...(list && { list: list.path }),
            fields: chosen,
            ...(list && first.trim() && most >= 1 && { first: Math.floor(most) }),
            ...(list && sort && { sort: { by: list.fields[Number(sort)].path, ...(down && { down }) } }),
            views: views.filter((v) => !without.includes(v)),
          },
          source.name,
        );
        onClose();
      }}
    >
      <Pick label="Data" value={id} onChange={setId} options={found.sources.map((s) => ({ value: s.id, label: `${s.name} (${KINDS[s.kind]})` }))} />
      {source?.file && <p className="truncate font-mono text-[11px] text-white/50">{source.file}</p>}
      {source?.why && <p className="text-xs text-white/60">{source.why}</p>}
      {source && !source.why && (
        <>
          {source.needs && (
            <>
              <Pick label={said(source.needs.name)} value={give} onChange={setGive} options={[...found.values.filter((v) => v.kind === source.needs!.kind).map((v) => ({ value: v.name, label: v.name })), { value: "typed", label: "Something I type" }]} />
              {give === "typed" && typed.field("Which")}
            </>
          )}
          {ways.length > 1 && <Pick label="Show" value={way!} onChange={setAs} options={ways} />}
          {list && found.item && !found.item.live && (
            <p className="text-[11px] text-white/50">
              {found.item.count > 1 ? `The ${found.item.count} <${found.item.name}> samples become one that repeats.` : `The <${found.item.name}> repeats.`}
            </p>
          )}
          <fieldset className="space-y-1.5 border-t border-white/10 pt-1.5">
            <legend className="sr-only">What shows where</legend>
            {slots.map((s) => (
              <Pick key={s.id} label={slotName(s)} value={fills(s)} onChange={(v) => setPicked({ ...picked, [key(s.id)]: v })} options={[{ value: AS_IS, label: s.needed ? "Pick one" : "Keep it as it is" }, ...fields.map((f) => ({ value: f.path, label: pathName(f, "The text itself") }))]} />
            ))}
            {!slots.length && <p className="text-xs text-white/60">There's no text or picture in it to fill. Add one first.</p>}
          </fieldset>
          {list && (
            <>
              <Field label="Show at most">{(at) => <input id={at} type="number" min={1} step={1} value={first} placeholder="All" onChange={(e) => setFirst(e.target.value)} className={box} />}</Field>
              <Pick label="Sort by" value={sort} onChange={setSort} options={[{ value: "", label: "As it comes" }, ...list.fields.flatMap((f, i) => (f.kind === "boolean" ? [] : [{ value: String(i), label: pathName(f, "The text itself") }]))]} />
              {sort && (
                <label className="flex items-center gap-2 text-xs text-white/70">
                  <input type="checkbox" checked={down} onChange={(e) => setDown(e.target.checked)} className={tick} /> Largest or last first
                </label>
              )}
            </>
          )}
          {views.length > 0 && (
            <fieldset aria-label="Also say something" className="space-y-1 border-t border-white/10 pt-1.5">
              <p className="text-xs text-white/70">Also say something</p>
              {views.map((v) => (
                <label key={v} className="flex items-center gap-2 text-xs text-white/80">
                  <input type="checkbox" checked={!without.includes(v)} onChange={(e) => setWithout(e.target.checked ? without.filter((x) => x !== v) : [...without, v])} className={tick} /> {VIEWS[v]}
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      <div className="flex justify-end gap-1 pt-1">
        <button type="button" onClick={onClose} className={quiet}>
          Cancel
        </button>
        <button type="submit" disabled={!ready} className={button}>
          Look at the change
        </button>
      </div>
    </form>
  );
}

type Draft = { name: string; rules: Record<string, string | boolean> };
const draftOf = (f: FormField): Draft => ({ name: f.name, rules: Object.fromEntries(Object.entries(f.rules).map(([k, v]) => [k, typeof v === "number" ? String(v) : (v ?? "")])) });
const rulesOf = ({ rules }: Draft): FieldRules => {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(rules)) {
    if (v === true) out[k] = true;
    else if (typeof v === "string" && v.trim()) out[k] = k === "message" ? v : Number(v);
  }
  return out as FieldRules;
};
const LENGTHS = /^(?:text|email|password|search|tel|url|textarea)$/;

function SetUp({ found, onSave, onClose }: { found: PartForm; onSave: (change: FormChange) => void; onClose: () => void }) {
  const [drafts, setDrafts] = useState(() => found.fields.map(draftOf));
  const [open, setOpen] = useState<number | null>(null);
  const [runId, setRunId] = useState("");
  const [after, setAfter] = useState("clear");
  const [go, setGo] = useState("");
  const [done, setDone] = useState("Thank you. It was sent.");
  const [failed, setFailed] = useState("That didn't work. Try again.");
  const run = found.runs.find((r) => r.id === runId);
  const put = (i: number, change: Partial<Draft>) => setDrafts(drafts.map((d, j) => (j === i ? { ...d, ...change } : d)));
  const rule = (i: number, name: string, value: string | boolean) => put(i, { rules: { ...drafts[i].rules, [name]: value } });
  const pick = (id: string) => {
    setRunId(id);
    const asks = found.runs.find((r) => r.id === id)?.asks;
    if (!asks) return;
    // Fields take the names the function knows them by.
    const names = matchNames(found.fields.filter((f) => !f.why).map((f) => ({ id: String(f.index), called: [f.label, drafts[f.index].name, f.type] })), asks.map((a) => a.name));
    const only = asks.length === 1 && found.fields.length === 1 ? asks[0].name : undefined;
    setDrafts(drafts.map((d, i) => ({ ...d, name: only ?? names[String(i)] ?? d.name })));
  };
  const usable = found.fields.filter((f) => !f.why);
  const wrong = run?.asks && [
    ...usable.filter((f) => !run.asks!.some((a) => a.name === drafts[f.index].name)).map((f) => `${run.name} doesn't take ${drafts[f.index].name}.`),
    ...run.asks.filter((a) => !a.optional && !usable.some((f) => drafts[f.index].name === a.name)).map((a) => `${run.name} also needs ${a.name}.`),
  ];
  const ready = usable.every((f) => drafts[f.index].name.trim()) && (!runId || (run && !run.why && !wrong?.length && (after !== "go" || go.trim().startsWith("/"))));
  return (
    <form
      aria-label="Set up the form"
      className="mt-2 space-y-2 rounded-lg bg-white/5 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onSave({
          fields: usable.map((f) => ({ index: f.index, name: drafts[f.index].name.trim(), rules: rulesOf(drafts[f.index]) })),
          ...(run && { submit: { run: run.id, done, failed, ...(after === "clear" ? { after: { clear: true as const } } : after === "go" ? { after: { go: go.trim() } } : {}) } }),
        });
        onClose();
      }}
    >
      {!found.sends && !found.why && (
        <>
          <Pick label="Send it to" value={runId} onChange={pick} options={[{ value: "", label: found.runs.length ? "Not yet" : "Nothing in the app takes a form yet" }, ...found.runs.map((r) => ({ value: r.id, label: r.name }))]} />
          {run?.file && <p className="truncate font-mono text-[11px] text-white/50">{run.file}</p>}
          {run?.why && <p className="text-xs text-white/60">{run.why}</p>}
          {!found.runs.length && <p className="text-xs text-white/60">A form is sent to a function of your app, such as saveContact. This doesn't make a server or a database.</p>}
        </>
      )}
      <ul className="space-y-1.5">
        {found.fields.map((f) => {
          const { name, rules } = drafts[f.index];
          return (
            <li key={f.index} className="rounded-md border border-white/10 p-1.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-white">{f.label}</span>
                {!f.why && (
                  <button type="button" aria-expanded={open === f.index} aria-label={`Rules for ${f.label}`} onClick={() => setOpen(open === f.index ? null : f.index)} className={quiet}>
                    Rules
                  </button>
                )}
              </div>
              {f.why ? (
                <p className="text-[11px] text-white/60">{f.why}</p>
              ) : (
                <>
                  <Field label="Name">
                    {(at) =>
                      run?.asks?.length ? (
                        <select id={at} aria-label={`Name of ${f.label}`} value={name} onChange={(e) => put(f.index, { name: e.target.value })} className={box}>
                          {!run.asks.some((a) => a.name === name) && <option value={name}>{name}</option>}
                          {run.asks.map((a) => (
                            <option key={a.name} value={a.name}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input id={at} aria-label={`Name of ${f.label}`} value={name} onChange={(e) => put(f.index, { name: e.target.value })} className={box} />
                      )
                    }
                  </Field>
                  {open === f.index && (
                    <div className="mt-1.5 space-y-1.5">
                      <label className="flex items-center gap-2 text-xs text-white/80">
                        <input type="checkbox" checked={rules.required === true} onChange={(e) => rule(f.index, "required", e.target.checked)} className={tick} /> Has to be filled in
                      </label>
                      {/^(?:text|email)$/.test(f.type) && (
                        <label className="flex items-center gap-2 text-xs text-white/80">
                          <input type="checkbox" checked={rules.email === true} onChange={(e) => rule(f.index, "email", e.target.checked)} className={tick} /> Is an email address
                        </label>
                      )}
                      {(LENGTHS.test(f.type) ? [["minLength", "Shortest"], ["maxLength", "Longest"]] : /^(?:number|range)$/.test(f.type) ? [["min", "Smallest"], ["max", "Largest"]] : []).map(([k, label]) => (
                        <Field key={k} label={label}>
                          {(at) => <input id={at} type="number" step={/Length/.test(k) ? 1 : "any"} min={/Length/.test(k) ? 0 : undefined} value={String(rules[k] ?? "")} onChange={(e) => rule(f.index, k, e.target.value)} className={box} />}
                        </Field>
                      ))}
                      <Field label="If it's wrong">{(at) => <input id={at} value={String(rules.message ?? "")} placeholder="The browser's own words" onChange={(e) => rule(f.index, "message", e.target.value)} className={box} />}</Field>
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {run && !run.why && (
        <>
          {wrong?.map((w) => (
            <p key={w} className="text-xs text-amber-200">
              {w}
            </p>
          ))}
          <Pick label="Then" value={after} onChange={setAfter} options={[{ value: "clear", label: "Clear the form" }, { value: "keep", label: "Keep what's typed" }, { value: "go", label: "Go to a page" }]} />
          {after === "go" ? (
            <Pick label="Page" value={go} onChange={setGo} options={found.pages.map((p) => ({ value: p, label: p }))} />
          ) : (
            <Field label="Say when sent">{(at) => <input id={at} value={done} onChange={(e) => setDone(e.target.value)} className={box} />}</Field>
          )}
          <Field label="Say if it fails">{(at) => <input id={at} value={failed} onChange={(e) => setFailed(e.target.value)} className={box} />}</Field>
        </>
      )}
      <div className="flex justify-end gap-1">
        <button type="button" onClick={onClose} className={quiet}>
          Cancel
        </button>
        <button type="submit" disabled={!ready} className={button}>
          Look at the change
        </button>
      </div>
    </form>
  );
}

export default function ConnectPanel({ target, version, locked, fields: hasFields, onData, onForm }: Props) {
  const place = JSON.stringify(target);
  const [data, setData] = useState<{ at: string; found: PartData | string } | null>(null);
  const [form, setForm] = useState<{ at: string; found: PartForm } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const at = `${place} ${version}`;
  useEffect(() => {
    let gone = false;
    setOpen(null);
    if (!hasFields) return setForm(null);
    void ask({ action: "form", target }).then((r) => !gone && setForm(r.ok && r.action === "form" ? { at, found: r } : null));
    return () => void (gone = true);
    // `at` stands for the target, which is a new object each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, hasFields]);
  // Reading every source takes a moment, so it's done when it's asked for.
  const readData = async () => {
    setBusy(true);
    const r = await ask({ action: "data", target });
    setBusy(false);
    setData({ at, found: r.ok ? (r.action === "data" ? r : "Unexpected answer from the dev server.") : r.error });
    setOpen(`data ${at}`);
  };
  const fields = form?.at === at ? form.found : null;
  const found = data?.at === at ? data.found : null;
  const off = Boolean(locked);
  return (
    <>
      <section aria-label="Data" className={section}>
        <h3 className={heading}>Data</h3>
        {open === `data ${at}` && found ? (
          typeof found === "string" || found.why || !found.sources.length ? (
            <p className="text-xs text-white/60">{typeof found === "string" ? found : (found.why ?? "Nothing in the app gives data that fits here. Data comes from a hook, a store, a request function or a list that a file exports, with types that say what's in it.")}</p>
          ) : (
            <Connect found={found} onConnect={onData} onClose={() => setOpen(null)} />
          )
        ) : (
          <button type="button" disabled={off || busy} onClick={() => void readData()} className={add}>
            <Database size={12} /> {busy ? "Looking…" : "Connect data"}
          </button>
        )}
      </section>
      {fields && (
        <section aria-label="Form" className={section}>
          <h3 className={heading}>Form</h3>
          {fields.why && <p className="mb-1.5 text-xs text-white/60">{fields.why}</p>}
          {open === `form ${at}` ? (
            <SetUp found={fields} onSave={onForm} onClose={() => setOpen(null)} />
          ) : (
            <button type="button" disabled={off} onClick={() => setOpen(`form ${at}`)} className={add}>
              <Send size={12} /> {fields.made ? "Make it a form" : fields.sends ? "Change the fields" : "Set up the form"}
            </button>
          )}
        </section>
      )}
    </>
  );
}
