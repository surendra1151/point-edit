/**
 * What HTML allows inside what, for the mistakes a drop can make: the ones a
 * browser repairs by moving things around (so React's page and the real one
 * no longer match), or that leave a control nobody can use. Tags are
 * lowercase. Anything not listed here is allowed.
 */

const set = (tags: string) => new Set(tags.split(" "));

/** These hold only what's listed. */
const ONLY: Record<string, { holds: Set<string>; say: string }> = {
  ul: { holds: set("li script template"), say: "A list holds only list items" },
  ol: { holds: set("li script template"), say: "A list holds only list items" },
  menu: { holds: set("li script template"), say: "A list holds only list items" },
  dl: { holds: set("dt dd div script template"), say: "A description list holds only its terms and descriptions" },
  table: { holds: set("caption colgroup thead tbody tfoot script template"), say: "A table holds only its header, rows and cells" },
  thead: { holds: set("tr script template"), say: "Here a table holds only rows" },
  tbody: { holds: set("tr script template"), say: "Here a table holds only rows" },
  tfoot: { holds: set("tr script template"), say: "Here a table holds only rows" },
  tr: { holds: set("td th script template"), say: "A table row holds only cells" },
  colgroup: { holds: set("col template"), say: "A table holds only its header, rows and cells" },
  select: { holds: set("option optgroup hr script template"), say: "A menu of choices holds only choices" },
  optgroup: { holds: set("option script template"), say: "A menu of choices holds only choices" },
};
/** These go only in what's listed. */
const NEEDS: Record<string, { in: Set<string>; say: string }> = {
  li: { in: set("ul ol menu"), say: "A list item goes only in a list" },
  tr: { in: set("thead tbody tfoot table"), say: "A table row goes only in a table" },
  td: { in: set("tr"), say: "A table cell goes only in a table row" },
  th: { in: set("tr"), say: "A table cell goes only in a table row" },
  thead: { in: set("table"), say: "That goes only in a table" },
  tbody: { in: set("table"), say: "That goes only in a table" },
  tfoot: { in: set("table"), say: "That goes only in a table" },
  dt: { in: set("dl div"), say: "That goes only in a description list" },
  dd: { in: set("dl div"), say: "That goes only in a description list" },
};
/** What ends a paragraph when a browser reads it. */
const BLOCK = set(
  "address article aside blockquote details dialog div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main menu nav ol p pre search section table ul",
);
const CONTROL = set("a button input select textarea");
const EMPTY = set("area base br col embed hr img input link meta source track wbr textarea");

/**
 * Why something can't go there, or null when it can. `around` is what it
 * would be in, nearest first; an empty name stands for something unknown (a
 * component), which nothing is assumed about. `top` is its outer tag and
 * `within` the tags inside it.
 */
export function cantGo(around: string[], top: string, within: Iterable<string> = []): string | null {
  const [holder = ""] = around;
  if (holder && EMPTY.has(holder)) return "That can't hold anything";
  if (top && ONLY[holder] && !ONLY[holder].holds.has(top)) return ONLY[holder].say;
  if (holder && NEEDS[top] && !NEEDS[top].in.has(holder)) return NEEDS[top].say;
  const all = new Set([top, ...within]);
  const has = (tags: Set<string>) => [...all].some((t) => tags.has(t));
  for (const tag of around) {
    if (tag === "p" && has(BLOCK)) return "A paragraph holds only text and small things in it";
    if (tag === "button" && has(CONTROL)) return "A button can't hold another control";
    if (tag === "a" && has(CONTROL)) return "A link can't hold another control";
    if (tag === "form" && all.has("form")) return "A form can't hold another form";
  }
  return null;
}
