import { useEffect, useState } from "react";
import type { AppPages, ItemList, ItemPart, ItemSource, PageItem } from "@point-edit/core";
import { ask } from "../editing";
import { field, label } from "./pageFields";

/** What a page for one item shows, and what leads to it. */
export type ItemChoice = { item: PageItem; noun: string; /** The one to open it with. */ value: string };

const PARTS: [ItemPart, string][] = [
  ["picture", "Picture"],
  ["title", "Title"],
  ["text", "Text"],
  ["detail", "Price or other detail"],
];
const idOf = (s: ItemSource) => `${s.id} ${s.at}`;
const many = (noun: string) => (/[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : /(?:s|x|ch|sh)$/.test(noun) ? `${noun}es` : `${noun}s`);

/** Where the pages for items go: under the page that lists them, when there is one. */
export function itemAddress(noun: string, key: string, app: AppPages, under: string): string {
  const name = many(noun).replace(/\s+/g, "-");
  const list = app.pages.find((p) => !p.params.length && p.address.startsWith(under) && p.address.split("/").at(-1)!.toLowerCase() === name);
  return `${list?.address ?? `${under}${name}`}/:${key.replace(/^_+/, "")}`;
}

const first = (s: ItemSource): ItemChoice => ({ item: { source: s.id, at: s.at, key: s.keys[0].name, shows: s.fits }, noun: s.noun, value: s.keys[0].values?.[0] ?? "" });

export function ItemFields({ choice, onChoose }: { choice: ItemChoice | null; onChoose: (next: ItemChoice) => void }) {
  const [sources, setSources] = useState<ItemSource[] | string | null>(null);
  const [lists, setLists] = useState<ItemList[] | null>(null);
  useEffect(() => {
    let on = true;
    void ask({ action: "items" }).then((r) => {
      if (!on) return;
      if (!r.ok || r.action !== "items") return setSources(r.ok ? "Unexpected answer from the dev server." : r.error);
      setSources(r.sources);
      if (r.sources[0]) onChoose(first(r.sources[0]));
    });
    return () => {
      on = false;
    };
    // Asked for once, when it's picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const source = choice?.item.source;
  const at = choice?.item.at;
  useEffect(() => {
    if (source === undefined || at === undefined) return;
    let on = true;
    setLists(null);
    void ask({ action: "item-lists", source, at }).then((r) => on && setLists(r.ok && r.action === "item-lists" ? r.lists : []));
    return () => {
      on = false;
    };
  }, [source, at]);

  if (sources === null) return <p role="status" className="mt-3 text-white/60">Reading the app's data…</p>;
  if (typeof sources === "string") return <p role="alert" className="mt-3 text-amber-200">{sources}</p>;
  if (!sources.length || !choice)
    return (
      <p role="alert" className="mt-3 text-amber-200">
        Nothing in this app gives items a page could be for. It needs a list with an id or slug for each item, or a hook or function that gets one by its id, exported from a file of the app.
      </p>
    );
  const { item } = choice;
  const now = sources.find((s) => s.id === item.source && s.at === item.at)!;
  const change = (more: Partial<PageItem>) => onChoose({ ...choice, item: { ...item, ...more } });
  const key = now.keys.find((k) => k.name === item.key);
  const links = lists?.filter((l) => l.whole || l.texts.length) ?? [];
  const [stuck] = lists?.filter((l) => l.why) ?? [];
  return (
    <>
      <label className={label}>
        Data
        <select value={idOf(now)} onChange={(e) => onChoose(first(sources.find((s) => idOf(s) === e.target.value)!))} className={field}>
          {sources.map((s) => (
            <option key={idOf(s)} value={idOf(s)}>
              {s.gives === "one" ? `${s.name}: gets one ${s.noun}` : `${s.name}${s.at ? `, ${s.at}` : ""}: finds the ${s.noun} in the list`}
            </option>
          ))}
        </select>
      </label>
      {now.keys.length > 1 && (
        <label className={label}>
          In the address
          <select
            value={item.key}
            onChange={(e) => onChoose({ ...choice, item: { ...item, key: e.target.value }, value: now.keys.find((k) => k.name === e.target.value)?.values?.[0] ?? "" })}
            className={field}
          >
            {now.keys.map((k) => (
              <option key={k.name}>{k.name}</option>
            ))}
          </select>
        </label>
      )}
      <fieldset className="mt-3">
        <legend className="font-semibold">What it shows</legend>
        <div className="grid grid-cols-2 gap-x-2">
          {PARTS.map(([part, name]) => (
            <label key={part} className="mt-1.5 block text-white/75">
              {name}
              <select
                value={item.shows[part] ?? ""}
                onChange={(e) => {
                  const { [part]: _, ...rest } = item.shows;
                  change({ shows: e.target.value ? { ...rest, [part]: e.target.value } : rest });
                }}
                className={field}
              >
                <option value="">Nothing</option>
                {now.fields.filter((f) => part !== "picture" || f.kind !== "number").map((f) => (
                  <option key={f.path}>{f.path}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </fieldset>
      {!Object.keys(item.shows).length && <p role="alert" className="mt-1 text-amber-200">Pick at least one thing to show.</p>}
      {links.length > 0 && (
        <label className={label}>
          Link each {choice.noun} to its page from
          <select
            value={item.link ? JSON.stringify([item.link.list, item.link.text]) : ""}
            onChange={(e) => {
              const { link: _, ...rest } = item;
              const [list, text] = e.target.value ? (JSON.parse(e.target.value) as [string, string | null]) : [];
              onChoose({ ...choice, item: { ...rest, ...(list && { link: { list, ...(text && { text }) } }) } });
            }}
            className={field}
          >
            <option value="">No links yet</option>
            {links.flatMap((l) => [
              ...(l.whole ? [<option key={l.id} value={JSON.stringify([l.id, undefined])}>{`${l.name}: the whole item`}</option>] : []),
              ...l.texts.map((t) => <option key={`${l.id} ${t}`} value={JSON.stringify([l.id, t])}>{`${l.name}: only its ${t}`}</option>),
            ])}
          </select>
        </label>
      )}
      {!links.length && stuck && <p className="mt-3 text-white/60">The items in {stuck.name} take clicks already, so link them in the code.</p>}
      <label className={label}>
        Open it with this {key?.name ?? "id"}
        <input required value={choice.value} list="pe-item-values" onChange={(e) => onChoose({ ...choice, value: e.target.value })} placeholder="One you have, to see the page with" className={`${field} font-mono`} />
        <datalist id="pe-item-values">{key?.values?.map((v) => <option key={v} value={v} />)}</datalist>
      </label>
    </>
  );
}
