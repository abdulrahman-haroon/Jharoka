export type Entry = { id: string; group: string; title: string; sub: string; words?: string };

const PER_GROUP = 6;

function score(entry: Entry, terms: string[]) {
  const title = entry.title.toLowerCase();
  const rest = `${entry.sub} ${entry.words ?? ""}`.toLowerCase();
  let total = 0;
  for (const term of terms) {
    const at = title.indexOf(term);
    if (at === 0) total += 4;
    else if (at > 0) total += /[\s\-_./]/.test(title[at - 1]) ? 3 : 2;
    else if (rest.includes(term)) total += 1;
    else return 0;
  }
  return total;
}

export function search<T extends Entry>(entries: T[], query: string, groups: readonly string[]): T[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const asked = terms.join(" ");
  const page = entries.find((e) => e.group === "Pages" && e.title.toLowerCase() === asked);
  const hits = groups.flatMap((group) => {
    const own = entries.filter((e) => e.group === group && e !== page);
    if (!terms.length) return own.slice(0, PER_GROUP);
    return own
      .map((entry) => ({ entry, rank: score(entry, terms) }))
      .filter((x) => x.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, PER_GROUP)
      .map((x) => x.entry);
  });
  return page ? [page, ...hits] : hits;
}
