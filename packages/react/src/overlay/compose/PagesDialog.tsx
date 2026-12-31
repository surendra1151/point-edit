import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, FilePlus2, MoreHorizontal, Search } from "lucide-react";
import type { AppPage, AppPages, NewPage } from "@point-edit/core";
import { ask } from "../editing";
import { Dialog, dialogButton } from "./Dialog";
import { PanelTitle } from "./LeftPanel";
import { itemAddress, ItemFields, type ItemChoice } from "./ItemFields";
import { field, label } from "./pageFields";
import { filled, pageNow, pathFor, seenValues } from "./pageMoves";
import { PageOptions, type PageAsk, type PageJob } from "./PageOptions";

type Props = {
  /** Changes made in the page that aren't in the code: another page doesn't have them. */
  unsaved: number;
  canAdd: boolean;
  canDelete: boolean;
  onOpen: (path: string, address: string, name: string) => void;
  /** `address` is the one to open: with an item in it, when the page is for many. */
  onMake: (page: NewPage, path: string, address: string) => void;
  onChange: (page: AppPage, ask: PageAsk, app: AppPages) => void;
  /** Where its questions show, over everything. */
  over: Element;
  onFold: () => void;
};

/** The app's pages: open one, or add one. */
export function PagesPanel({ unsaved, canAdd, canDelete, onOpen, onMake, onChange, over, onFold }: Props) {
  const [app, setApp] = useState<AppPages | string | null>(null);
  const [adding, setAdding] = useState(false);
  const [asked, setAsked] = useState<AppPage | null>(null);
  /** The page something is done with, and what. */
  const [about, setAbout] = useState<AppPage | null>(null);
  const [job, setJob] = useState<PageJob | null>(null);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  useEffect(() => {
    let on = true;
    const read = () => void ask({ action: "pages" }).then((r) => on && setApp(!r.ok ? r.error : r.action === "pages" ? r : "Unexpected answer from the dev server."));
    read();
    window.addEventListener("pe:written", read);
    return () => {
      on = false;
      window.removeEventListener("pe:written", read);
    };
  }, []);
  const close = () => {
    setAdding(false);
    setAsked(null);
    setAbout(null);
    setJob(null);
    setLeaving(null);
  };
  const deleting = about && job === "delete";
  const open = (page: AppPage, values: Record<string, string> = {}) => {
    if (typeof app !== "object" || !app) return;
    if (page.params.length && !Object.keys(values).length) return setAsked(page);
    const address = filled(page.address, values);
    const go = () => onOpen(pathFor(address, app), address, page.name);
    if (unsaved) setLeaving(() => go);
    else go();
  };
  const question = typeof app === "object" && app && (adding || asked || about || leaving) ? (
    <Dialog
      title={leaving ? "Leave this page?" : adding ? "New page" : asked ? asked.address : about ? (job === "delete" ? `Delete ${about.address}?` : job ? `${job === "address" ? "Address" : "Browser tab title"} of ${about.address}` : about.address) : ""}
      border={leaving ? "border-amber-400/50" : deleting ? "border-red-500/60" : "border-white/20"}
      role={leaving || deleting ? "alertdialog" : "dialog"}
      step={`${typeof app}${Boolean(leaving)}${adding}${asked?.address}${about?.address}${job}`}
      onClose={close}
    >
      {leaving ? (
        <p id="pe-dialog-text" className="mt-2 text-white/75">
          {unsaved === 1 ? "A change you made isn't" : `${unsaved} changes you made aren't`} in the code yet. Opening another page drops {unsaved === 1 ? "it" : "them"}, and this action cannot be undone.
        </p>
      ) : adding ? (
        <Add
          app={app}
          unsaved={unsaved}
          onMake={(...made) => {
            close();
            onMake(...made);
          }}
        />
      ) : asked ? (
        <Which page={asked} app={app} onOpen={(values) => open(asked, values)} />
      ) : (
        about && (
          <PageOptions
            page={about}
            app={app}
            job={job}
            unsaved={unsaved}
            canDelete={canDelete}
            onPick={setJob}
            onAsk={(a) => {
              close();
              onChange(about, a, app);
            }}
          />
        )
      )}
      <div className="mt-3 flex items-center gap-2">
        {(job || (leaving && asked)) && (
          <button type="button" onClick={() => (leaving ? setLeaving(null) : setJob(null))} className={`${dialogButton} mr-auto inline-flex items-center gap-1 text-white/70 hover:bg-white/10`}>
            <ChevronLeft size={12} /> Back
          </button>
        )}
        <button type="button" onClick={close} className={`${dialogButton} ml-auto text-white/70 hover:bg-white/10`}>
          Cancel
        </button>
        {leaving && (
          <button
            type="button"
            onClick={() => {
              close();
              leaving();
            }}
            className={`${dialogButton} bg-white text-black hover:bg-neutral-200`}
          >
            Open it
          </button>
        )}
        {(adding || asked || job) && !leaving && (
          <button type="submit" form="pe-pages" className={`${dialogButton} ${deleting ? "bg-red-500 text-white hover:bg-red-400" : "bg-white text-black hover:bg-neutral-200"}`}>
            {adding || job ? "See the change" : "Open"}
          </button>
        )}
      </div>
    </Dialog>
  ) : null;
  return (
    <section aria-label="Pages" className="flex min-h-0 flex-1 flex-col p-3">
      <PanelTitle title="Pages" close="Close pages" onClose={onFold}>
        {typeof app === "object" && app && !app.why && canAdd && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-semibold hover:bg-white/15">
            <FilePlus2 size={12} /> New page
          </button>
        )}
      </PanelTitle>
      {app === null ? (
        <p role="status" className="mt-2 text-white/60">
          Reading the app's routes…
        </p>
      ) : typeof app === "string" ? (
        <p role="alert" className="mt-2 text-amber-200">
          {app}
        </p>
      ) : (
        <List app={app} onOpen={open} onOptions={canAdd ? setAbout : undefined} />
      )}
      {question && createPortal(question, over)}
    </section>
  );
}

function List({ app, onOpen, onOptions }: { app: AppPages; onOpen: (page: AppPage) => void; onOptions?: (page: AppPage) => void }) {
  const [query, setQuery] = useState("");
  const found = app.pages.filter((p) => `${p.address} ${p.name} ${p.inside.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()));
  const here = pageNow(app);
  return (
    <>
      {app.why && <p className="mt-2 text-white/75">{app.why}</p>}
      {app.pages.length > 0 && (
        <>
          <label className="mt-3 flex items-center gap-1.5 rounded-lg pe-field px-2 py-1.5">
            <Search size={12} className="text-white/55" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a page…" aria-label="Find a page" className="w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-white/40" />
          </label>
          <ul aria-label="Pages" className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto [scrollbar-color:#ffffff40_transparent]">
            {found.map((p) => (
              <li key={p.address} className="flex items-center gap-0.5">
                <button type="button" aria-current={p === here ? "page" : undefined} onClick={() => onOpen(p)} className={`min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left hover:bg-white/10 ${p === here ? "bg-white/15" : ""}`}>
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                    {p === here && <span className="shrink-0 text-[10px] text-white/70">Open now</span>}
                  </span>{" "}
                  <span className="block truncate font-mono text-[11px] text-white/50">
                    {p.address}
                    {p.inside.length > 0 && ` in ${p.inside.join(", ")}`}
                  </span>
                </button>
                {onOptions && (
                  <button type="button" aria-label={`Options for ${p.address}`} title="Address, tab title, delete" onClick={() => onOptions(p)} className="shrink-0 rounded p-1.5 text-white/55 hover:bg-white/10 hover:text-white">
                    <MoreHorizontal size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!found.length && <p className="mt-2 text-white/55">No page like that.</p>}
        </>
      )}
    </>
  );
}

/** A page for one of many: which one? */
function Which({ page, app, onOpen }: { page: AppPage; app: AppPages; onOpen: (values: Record<string, string>) => void }) {
  const seen = useMemo(() => seenValues(page.address, app), [page, app]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(page.params.map((p, i) => [p, seen[i]?.[0] ?? ""])));
  return (
    <form
      id="pe-pages"
      onSubmit={(e) => {
        e.preventDefault();
        if (page.params.every((p) => values[p]?.trim())) onOpen(values);
      }}
    >
      <p id="pe-dialog-text" className="mt-2 text-white/75">
        This page shows one of many. Which one?
      </p>
      {page.params.map((p, i) => (
        <label key={p} className={label}>
          {p}
          <input data-first={i ? undefined : ""} required value={values[p]} list={`pe-seen-${p}`} onChange={(e) => setValues({ ...values, [p]: e.target.value })} className={`${field} font-mono`} />
          <datalist id={`pe-seen-${p}`}>{seen[i]?.map((v) => <option key={v} value={v} />)}</datalist>
        </label>
      ))}
    </form>
  );
}

const addressFor = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\d]+/g, "-")
    .replace(/^-|-$/g, "");

function Add({ app, unsaved, onMake }: { app: AppPages; unsaved: number; onMake: Props["onMake"] }) {
  const copies = app.pages.filter((p) => p.copy);
  const [named, setName] = useState<string | null>(null);
  const [choice, setChoice] = useState<ItemChoice | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [start, setStart] = useState<NewPage["start"]>("sections");
  const [copy, setCopy] = useState(copies[0]?.address ?? "");
  const [place, setPlace] = useState(app.places[0]?.id ?? "");
  const [menu, setMenu] = useState("");
  const [title, setTitle] = useState("");
  const at = app.places.find((p) => p.id === place);
  const under = !at || at.address === "/" ? "/" : `${at.address}/`;
  const item = start === "item" ? choice : null;
  const name = named ?? (item ? `${item.noun[0].toUpperCase()}${item.noun.slice(1)}` : "");
  const address = `/${(typed ?? (item ? itemAddress(item.noun, item.item.key, app, under) : `${under}${addressFor(name)}`)).trim().replace(/^\/+/, "")}`;
  const plain = (a: string) => a.replace(/(.)\/$/, "$1").toLowerCase().replace(/[:$][^/]+/g, ":");
  const taken = app.pages.some((p) => plain(p.address) === plain(address));
  const inside = (p: AppPages["places"][number]) => `${p.inside.length ? p.inside.join(", then ") : "Nothing around it"}${p.address === "/" ? "" : `, under ${p.address}`}${p.pages.length ? ` (like ${p.pages.slice(0, 2).join(" and ")})` : ""}`;
  return (
    <form
      id="pe-pages"
      // Its buttons stay in sight above the bar at the bottom.
      className="-mx-1 max-h-[calc(100dvh-17rem)] overflow-y-auto [scrollbar-color:#ffffff40_transparent] px-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || taken || (start === "item" && (!item || !item.value.trim() || !Object.keys(item.item.shows).length))) return;
        const at = item ? address.replace(/[:$]\w+/, () => encodeURIComponent(item.value.trim())) : address;
        onMake({ name: name.trim(), address, start, place, ...(start === "copy" && { copy }), ...(item ? { item: item.item } : menu && { menu }), ...(title.trim() && { title: title.trim() }) }, pathFor(at, app), at);
      }}
    >
      <p id="pe-dialog-text" className="mt-2 text-white/75">
        It's written the way your other pages are. You see the change before anything is written.
        {unsaved > 0 && ` The page opens after that, which drops ${unsaved === 1 ? "the change" : `the ${unsaved} changes`} you haven't put in the code.`}
      </p>
      <label className={label}>
        Start with
        <select value={start} onChange={(e) => setStart(e.target.value as NewPage["start"])} className={field}>
          <option value="sections">A heading, text and a button</option>
          <option value="empty">An empty page</option>
          <option value="item">A page for each item, such as a product</option>
          {copies.length > 0 && <option value="copy">A copy of a page</option>}
        </select>
      </label>
      {start === "item" && <ItemFields choice={choice} onChoose={setChoice} />}
      <label className={label}>
        Name
        <input data-first="" required value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="About us" className={field} />
      </label>
      <label className={label}>
        Address
        <input required value={address} onChange={(e) => setTyped(e.target.value)} aria-invalid={taken} className={`${field} font-mono`} />
      </label>
      {taken && (
        <p role="alert" className="mt-1 text-amber-200">
          There is a page at {address} already.
        </p>
      )}
      {!app.title.why && (
        <label className={label}>
          Browser tab title (optional)
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={app.title.like ? `Like “${app.title.like}”` : undefined} className={field} />
        </label>
      )}
      {start === "copy" && (
        <label className={label}>
          Page to copy
          <select
            value={copy}
            onChange={(e) => {
              setCopy(e.target.value);
              // Its copy goes where it is, unless you say otherwise.
              const home = app.places.find((p) => p.pages.includes(e.target.value));
              if (home) setPlace(home.id);
            }}
            className={field}
          >
            {copies.map((p) => (
              <option key={p.address} value={p.address}>
                {p.address} ({p.name})
              </option>
            ))}
          </select>
        </label>
      )}
      {app.places.length > 1 && (
        <label className={label}>
          Shown inside
          <select value={place} onChange={(e) => setPlace(e.target.value)} className={field}>
            {app.places.map((p) => (
              <option key={p.id} value={p.id}>
                {inside(p)}
              </option>
            ))}
          </select>
        </label>
      )}
      {app.menus.length > 0 && start !== "item" && (
        <label className={label}>
          Link to it from
          <select value={menu} onChange={(e) => setMenu(e.target.value)} className={field}>
            <option value="">No link yet</option>
            {app.menus.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}: {m.links.slice(0, 4).join(", ")}
                {m.links.length > 4 ? "…" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
    </form>
  );
}
