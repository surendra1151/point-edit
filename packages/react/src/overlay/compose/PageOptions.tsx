import { useEffect, useState } from "react";
import type { AppPage, AppPages, PageFacts, PageLink } from "@point-edit/core";
import { ask } from "../editing";
import { baseOf, pageNow } from "./pageMoves";
import { field, label } from "./pageFields";

export type PageJob = "address" | "title" | "delete";
export type PageAsk = { do: "address"; to: string; under: string[] } | { do: "title"; title: string } | { do: "delete"; instead?: string };

const row = "w-full rounded-md px-2.5 py-2 text-left hover:bg-white/10 disabled:cursor-not-allowed disabled:hover:bg-transparent";

/** What can be done with a page, and what each comes to. */
export function PageOptions({ page, app, job, unsaved, canDelete, onPick, onAsk }: { page: AppPage; app: AppPages; job: PageJob | null; unsaved: number; canDelete: boolean; onPick: (job: PageJob) => void; onAsk: (ask: PageAsk) => void }) {
  const [facts, setFacts] = useState<PageFacts | string | null>(null);
  useEffect(() => {
    let on = true;
    void ask({ action: "page-facts", address: page.address }).then((r) => on && setFacts(!r.ok ? r.error : r.action === "page-facts" ? r : "Unexpected answer from the dev server."));
    return () => {
      on = false;
    };
  }, [page.address]);
  if (!facts)
    return (
      <p id="pe-dialog-text" role="status" className="mt-2 text-white/60">
        Finding what leads to this page…
      </p>
    );
  if (typeof facts === "string")
    return (
      <p id="pe-dialog-text" role="alert" className="mt-2 text-amber-200">
        {facts}
      </p>
    );
  if (job === "address") return <Address page={page} app={app} facts={facts} unsaved={unsaved} onAsk={onAsk} />;
  if (job === "title") return <Title facts={facts} onAsk={onAsk} />;
  if (job === "delete") return <Delete page={page} app={app} facts={facts} unsaved={unsaved} onAsk={onAsk} />;
  const items: { job: PageJob; name: string; says: string; why?: string }[] = [
    { job: "address", name: "Change address", says: "The links to it change too.", why: facts.fixed },
    { job: "title", name: "Browser tab title", says: facts.title.text ? `Now “${facts.title.text}”.` : "It has none of its own yet.", why: facts.title.why },
    { job: "delete", name: "Delete page", says: "Its route, its menu links and its file.", why: canDelete ? facts.stays : "Your team can't delete pages. A developer can." },
  ];
  return (
    <>
      <p id="pe-dialog-text" className="sr-only">
        What to do with this page
      </p>
      <ul className="mt-2 space-y-0.5">
        {items.map((i, n) => (
          <li key={i.job}>
            <button type="button" data-first={n ? undefined : ""} disabled={Boolean(i.why)} onClick={() => onPick(i.job)} className={row}>
              <span className={`block font-semibold ${i.why ? "text-white/50" : i.job === "delete" ? "text-red-300" : ""}`}>{i.name}</span>
              <span className="block text-white/60">{i.why ?? i.says}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

const SHOWN = 6;
/** Places in the code, to look at. */
function Places({ title, links }: { title: string; links: PageLink[] }) {
  if (!links.length) return null;
  return (
    <section className="mt-3">
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-1 space-y-1 text-white/70">
        {links.slice(0, SHOWN).map((l) => (
          <li key={`${l.file}:${l.line}:${l.code}`}>
            <span className="block break-all font-mono">
              {l.file}:{l.line}
            </span>
            <code className="block truncate text-white/50">{l.code}</code>
          </li>
        ))}
        {links.length > SHOWN && <li>and {links.length - SHOWN} more</li>}
      </ul>
    </section>
  );
}
const dropped = (unsaved: number) => (unsaved === 1 ? "the change" : `the ${unsaved} changes`);

function Address({ page, app, facts, unsaved, onAsk }: { page: AppPage; app: AppPages; facts: PageFacts; unsaved: number; onAsk: (ask: PageAsk) => void }) {
  const [typed, setTyped] = useState(page.address);
  const base = baseOf(app.base);
  const full = `/${typed.trim().replace(/^[#/]+|\/+$/g, "")}`;
  const to = base && full.startsWith(`${base}/`) ? full.slice(base.length) : full;
  const taken = to.toLowerCase() !== page.address.toLowerCase() && app.pages.some((p) => p.address.toLowerCase() === to.toLowerCase());
  const now = pageNow(app);
  const moves = now && (now.address === page.address || facts.under.includes(now.address));
  const changed = facts.menus.length + facts.links.length + facts.uses.length;
  return (
    <form
      id="pe-pages"
      onSubmit={(e) => {
        e.preventDefault();
        if (!taken && to !== page.address) onAsk({ do: "address", to, under: facts.under });
      }}
    >
      <p id="pe-dialog-text" className="mt-2 text-white/75">
        {changed ? `${changed === 1 ? "The link" : `The ${changed} links`} to it in the code ${changed === 1 ? "changes" : "change"} too.` : "No link in the code leads to it."} The old address stops working, also for bookmarks and links from elsewhere.
        {moves && unsaved > 0 && ` The page opens at its new address after that, which drops ${dropped(unsaved)} you haven't put in the code.`}
      </p>
      <label className={label}>
        New address
        <input data-first="" required value={typed} onChange={(e) => setTyped(e.target.value)} aria-invalid={taken} className={`${field} font-mono`} />
      </label>
      {taken && (
        <p role="alert" className="mt-1 text-amber-200">
          There is a page at {to} already.
        </p>
      )}
      {page.params.length > 0 && <p className="mt-1 text-white/55">Keep {page.address.split("/").filter((p) => /^[:$]/.test(p)).join(" and ")}: the page reads it.</p>}
      {facts.under.length > 0 && (
        <p className="mt-3 text-white/75">
          {facts.under.length === 1 ? "This page moves" : "These pages move"} with it: <span className="font-mono">{facts.under.join(", ")}</span>
        </p>
      )}
      <Places title="May lead here too. Look at these yourself, they aren't changed:" links={facts.maybe} />
    </form>
  );
}

function Title({ facts, onAsk }: { facts: PageFacts; onAsk: (ask: PageAsk) => void }) {
  const [title, setTitle] = useState(facts.title.text ?? "");
  return (
    <form
      id="pe-pages"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim() && title.trim() !== facts.title.text) onAsk({ do: "title", title: title.trim() });
      }}
    >
      <p id="pe-dialog-text" className="mt-2 text-white/75">
        What the browser tab says, and bookmarks and search results too.
      </p>
      <label className={label}>
        Title
        <input data-first="" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={facts.title.like} className={field} />
      </label>
      {facts.title.like && <p className="mt-1 text-white/55">Another page has “{facts.title.like}”.</p>}
    </form>
  );
}

function Delete({ page, app, facts, unsaved, onAsk }: { page: AppPage; app: AppPages; facts: PageFacts; unsaved: number; onAsk: (ask: PageAsk) => void }) {
  const [instead, setInstead] = useState("");
  const here = pageNow(app)?.address === page.address;
  return (
    <form
      id="pe-pages"
      onSubmit={(e) => {
        e.preventDefault();
        onAsk({ do: "delete", ...(instead && { instead }) });
      }}
    >
      <p id="pe-dialog-text" className="mt-2 text-red-100">
        This removes {page.name === page.address ? "the page" : page.name}
        {facts.menus.length > 0 && `, its ${facts.menus.length === 1 ? "menu link" : `${facts.menus.length} menu links`}`}
        {facts.file && ` and ${facts.file}`}. You can undo this only until the dev server restarts. After that, it can't be undone.
        {here && unsaved > 0 && ` The app's first page opens after that, which drops ${dropped(unsaved)} you haven't put in the code.`}
      </p>
      {facts.fileStays && <p className="mt-2 text-white/75">Its file stays: {facts.fileStays}.</p>}
      <Places title={facts.menus.length === 1 ? "Goes from the menu:" : "Go from the menus:"} links={facts.menus} />
      <Places title={facts.links.length === 1 ? "This link leads to it:" : "These links lead to it:"} links={facts.links} />
      {facts.links.length > 0 && (
        <label className={label}>
          {facts.links.length === 1 ? "That link then goes to" : "Those links then go to"}
          <select value={instead} onChange={(e) => setInstead(e.target.value)} className={field}>
            <option value="">Nowhere: leave {facts.links.length === 1 ? "it" : "them"} as {facts.links.length === 1 ? "it is" : "they are"}</option>
            {app.pages
              .filter((p) => p.address !== page.address && !p.params.length)
              .map((p) => (
                <option key={p.address} value={p.address}>
                  {p.address}
                </option>
              ))}
          </select>
        </label>
      )}
      <Places title="Has its address too. Look at these yourself, they aren't changed:" links={[...facts.uses, ...facts.maybe]} />
    </form>
  );
}
