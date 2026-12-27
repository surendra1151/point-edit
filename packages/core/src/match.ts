/** Names that mean the same in data, by what a part calls it. */
const SAME = [
  ["title", "name", "label", "heading", "headline", "subject"],
  ["description", "text", "body", "summary", "excerpt", "details", "content", "message", "subtitle", "bio"],
  ["image", "src", "picture", "photo", "avatar", "thumbnail", "cover", "logo", "icon"],
  ["link", "href", "url", "to", "path", "website"],
  ["price", "amount", "cost", "total"],
  ["date", "time", "created", "published", "updated", "when"],
  ["email", "mail"],
  ["phone", "tel", "mobile", "telephone"],
  ["quantity", "count", "qty", "number"],
];
const wordsOf = (s: string) => s.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z\d]+/).filter(Boolean);

/** How well a name fits what something is called: 0 not at all, 3 the same. */
export function fit(called: string, name: string): number {
  const [a, b] = [wordsOf(called), wordsOf(name)];
  if (!a.length || !b.length) return 0;
  if (a.join("") === b.join("")) return 3;
  if (a.some((w) => w.length > 2 && b.includes(w))) return 2;
  return SAME.some((group) => a.some((w) => group.includes(w)) && b.some((w) => group.includes(w))) ? 1 : 0;
}

/** The best name for each thing, each used once. */
export function matchNames(things: { id: string; called: string[] }[], names: string[], least = 0.5): Record<string, string> {
  const all = things.flatMap((thing, i) => names.map((name, j) => ({ id: thing.id, name, // What's one step further in is less likely meant.
    score: Math.max(0, ...thing.called.map((c) => fit(c, name))) - (name.includes(".") ? 1.5 : 0), at: i * 1000 + j })));
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const { id, name } of all.filter((x) => x.score >= least).sort((a, b) => b.score - a.score || a.at - b.at)) {
    if (out[id] !== undefined || used.has(name)) continue;
    out[id] = name;
    used.add(name);
  }
  return out;
}
