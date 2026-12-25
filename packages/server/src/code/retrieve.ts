// Stable ranking keeps approved/frequent project defaults first when relevance ties.
const alternatives = [["cart", "basket", "bag"], ["dialog", "modal"], ["select", "dropdown"], ["notification", "toast"], ["search", "lookup"]];
export function words(text: string) {
  return new Set(text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z0-9]{3,}/g));
}

export function relevant<T>(rows: T[], topic: string, key: (row: T) => string, limit: number) {
  const terms = words(topic);
  const related = new Set(alternatives.filter(group => group.some(w => terms.has(w))).flat());
  const lower = topic.toLowerCase();
  return rows.map(row => {
    const name = key(row);
    let score = lower.includes(name.toLowerCase()) ? 100 : 0;
    for (const term of words(name)) score += terms.has(term) ? 1 : related.has(term) ? 0.25 : 0;
    return { row, score };
  }).sort((a,b) => b.score - a.score).slice(0, limit).map(item => item.row);
}
