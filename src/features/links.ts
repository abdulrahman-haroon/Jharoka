export type LinkKind = "family" | "yours";
export type Edge = { a: string; b: string; kind: LinkKind };

const ROLES = new Set(["fe", "be", "web", "api", "ui", "frontend", "backend", "service", "services", "app", "portal", "site", "client", "server", "admin", "mobile", "gateway"]);

const tokens = (name: string) => name.toLowerCase().split(/[\s_\-.]+/).filter(Boolean);

export function stemOf(name: string): string[] {
  const all = tokens(name);
  let end = all.length;
  while (end > 1 && ROLES.has(all[end - 1])) end--;
  return all.slice(0, end);
}

const startsWith = (long: string[], short: string[]) => short.length > 0 && short.length <= long.length && short.every((t, i) => long[i] === t);

export function families(names: readonly string[]): Map<string, string> {
  const stems = names.map(stemOf);
  const parent = names.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < names.length; i++) {
    for (let j = 0; j < names.length; j++) {
      if (i === j || stems[i].join("").length < 3) continue;
      if (startsWith(stems[j], stems[i])) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, number[]>();
  names.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  const out = new Map<string, string>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const key = members.map((i) => stems[i].join(" ")).sort((a, b) => a.length - b.length)[0];
    for (const i of members) out.set(names[i], key);
  }
  return out;
}

export function edgesOf(names: readonly string[], manual: readonly (readonly [string, string])[]): Edge[] {
  const fam = families(names);
  const edges: Edge[] = [];
  const seen = new Set<string>();
  const add = (a: string, b: string, kind: LinkKind) => {
    const k = [a, b].sort().join("\u0000");
    if (a === b || seen.has(k)) return;
    seen.add(k);
    edges.push({ a, b, kind });
  };
  const byKey = new Map<string, string[]>();
  for (const n of names) {
    const key = fam.get(n);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), n]);
  }
  for (const members of byKey.values()) {
    if (members.length <= 4) members.forEach((a, i) => members.slice(i + 1).forEach((b) => add(a, b, "family")));
    else members.slice(1).forEach((b, i) => add(members[i], b, "family"));
  }
  const real = new Map(names.map((n) => [n.toLowerCase(), n]));
  for (const [x, y] of manual) {
    const a = real.get(x.toLowerCase());
    const b = real.get(y.toLowerCase());
    if (a && b) add(a, b, "yours");
  }
  return edges;
}

export function neighbours(edges: readonly Edge[], name: string): string[] {
  return edges.flatMap((e) => (e.a === name ? [e.b] : e.b === name ? [e.a] : []));
}

export function clustered<T extends { name: string }>(items: readonly T[], family: ReadonlyMap<string, string>): T[] {
  const placed = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = family.get(item.name);
    if (!key) {
      out.push(item);
      continue;
    }
    if (placed.has(key)) continue;
    placed.add(key);
    out.push(...items.filter((x) => family.get(x.name) === key));
  }
  return out;
}
