import { useState } from "react";
import type { DesignChange, DesignStyle, StyleKind } from "@point-edit/core";
import { readSaved, save } from "../../inspect/storage";
import { label, size, times, type Item } from "./items";
import { ChangeForm, hasTheme, TITLE, ValueField, type OnChange } from "./StyleForms";

/**
 * Values that are nearly the same, together: keep one, and the rest become it
 * through a reviewed change. Or say they're different, and it stops asking.
 */

const APART = "pe:different";
const MANY: Record<StyleKind, string> = { color: "colors", text: "text sizes", weight: "font weights", font: "fonts", spacing: "spacings", radius: "corners" };

/** What each value is nearly the same as, followed to the end, so each is in one group. The most used comes first. */
export function groupsOf(styles: DesignStyle[], kind: StyleKind): DesignStyle[][] {
  const byName = new Map(styles.filter((s) => s.kind === kind).map((s) => [s.name, s]));
  const groups = new Map<DesignStyle, DesignStyle[]>();
  for (const s of byName.values()) {
    if (!s.like) continue;
    const seen = new Set([s]);
    let end = s;
    for (let next = byName.get(s.like); next && !seen.has(next); next = next.like ? byName.get(next.like) : undefined) seen.add((end = next));
    if (end !== s) groups.set(end, [...(groups.get(end) ?? [end]), s]);
  }
  return [...groups.values()]
    .map((g) => g.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)))
    // One of them has to have a name for the others to use.
    .filter((g) => hasTheme() && g.some((s) => s.from !== "code"));
}

const idOf = (group: DesignStyle[]) => `${group[0].kind}:${group.map((s) => s.name).sort().join(",")}`;

function savedApart(): string[] {
  try {
    const list: unknown = JSON.parse(readSaved(APART) ?? "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The name the group can share when what's kept has none of its own: the most used one whose value can be changed. */
export const hostOf = (group: DesignStyle[]) => group.find((s) => s.from !== "code" && s.editable);

/**
 * Every value of the group becomes one, in one change: `keep`, or a value picked for them. One that's
 * written out in the code has no name for the others to use, so the shared name gets its value.
 */
export function keepOne(group: DesignStyle[], keep: DesignStyle | string): DesignChange | null {
  const named = typeof keep !== "string" && keep.from !== "code" ? keep : undefined;
  const into = named ?? hostOf(group);
  const [first, ...also] = group.filter((s) => s !== into && s.count > 0).map((s) => s.name);
  if (!into || !first) return null;
  return { do: "replace", kind: into.kind, name: first, also, with: into.name, ...(!named && { value: typeof keep === "string" ? keep : keep.value }) };
}

type Props = {
  groups: DesignStyle[][];
  /** Also those said to be different. */
  all: boolean;
  onChange: OnChange;
  onOpen: (item: Item) => void;
  say: (message: string) => void;
};

export function Similar({ groups, all, onChange, onOpen, say }: Props) {
  const [apart, setApart] = useState(savedApart);
  const [busy, setBusy] = useState(false);
  /** The group another value is being picked for, and that value. */
  const [picking, setPicking] = useState<{ id: string; value: string } | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const keep = async (group: DesignStyle[], one: DesignStyle) => {
    const change = keepOne(group, one);
    if (!change) return;
    setBusy(true);
    const text = await onChange(change);
    setBusy(false);
    setProblem(text ? { id: idOf(group), text } : null);
  };
  const split = (id: string) => {
    const next = [...new Set([...savedApart(), id])];
    save(APART, JSON.stringify(next));
    setApart(next);
    say("Kept as they are. “Nearly the same” still lists them.");
  };
  return (
    <>
      {groups.map((group) => {
        const id = idOf(group);
        const different = apart.includes(id);
        if (different && !all) return null;
        const title = `${group.length} similar ${MANY[group[0].kind]}`;
        return (
          <div key={id} role="group" aria-label={title} className="mb-2 rounded-lg border border-white/25 bg-white/5 p-2">
            <p className="font-semibold">{different ? title : `${title}: keep one?`}</p>
            <ul className="mt-1.5 space-y-1">
              {group.map((s) => (
                <li key={s.name} className="flex items-center gap-2">
                  {s.kind === "color" && <span className="size-6 shrink-0 rounded border border-white/30" style={{ background: s.value }} />}
                  <button type="button" onClick={() => onOpen(s)} title="See where it's used" className="group min-w-0 flex-1 text-left text-[11px] leading-tight">
                    <span className="block truncate font-mono font-semibold group-hover:underline">{label(s)}</span>
                    <span className="block truncate text-white/60">
                      {s.kind === "color" ? "" : `${size(s)} · `}
                      {s.kind === "color" ? times(s.count) : times(s.count).toLowerCase()}
                    </span>
                  </button>
                  {keepOne(group, s) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void keep(group, s)}
                      aria-label={`Keep ${label(s)}`}
                      className="shrink-0 rounded-md bg-white/10 px-2 py-1 text-[11px] font-semibold hover:bg-white/20 disabled:opacity-50"
                    >
                      Keep this
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {problem?.id === id && (
              <p role="alert" className="mt-1.5 break-words text-[11px] text-red-200">
                {problem.text}
              </p>
            )}
            {picking?.id === id ? (
              <ChangeForm
                go="Review change"
                ready={Boolean(picking.value.trim())}
                change={() => keepOne(group, picking.value.trim())!}
                onChange={onChange}
                onCancel={() => setPicking(null)}
              >
                <ValueField kind={group[0].kind} value={picking.value} onValue={(value) => setPicking({ id, value })} />
              </ChangeForm>
            ) : (
              <div className="mt-2 text-[11px] text-white/60">
                <p>All of them change to the one you keep. You see every change first.</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  {keepOne(group, "") && (
                    <button type="button" onClick={() => setPicking({ id, value: group[0].value })} className="underline hover:text-white">
                      Pick another {TITLE[group[0].kind]}
                    </button>
                  )}
                  {!different && (
                    <button type="button" onClick={() => split(id)} className="underline hover:text-white">
                      They're different
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
