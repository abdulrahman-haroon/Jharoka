export type ReferenceEntry = { key: string; name: string; path: string; role: string; extra: boolean };
export type ChipState = "chat" | "on" | "off";

export const ROLES = ["Front end", "Back end", "Admin", "Mobile", "Shared library"];
export const MAX_ROLE = 30;

const low = (s: string) => s.toLowerCase();

export function linkedKeys(links: readonly (readonly [string, string])[], project: string): string[] {
  const me = low(project);
  return links.flatMap(([a, b]) => (low(a) === me ? [b] : low(b) === me ? [a] : []));
}

export function chipsFor(entries: readonly ReferenceEntry[], remembered: readonly string[], project: string, selected: readonly string[], inChat: readonly string[]) {
  const wanted = new Set([...remembered, ...selected, ...inChat].map(low));
  return entries
    .filter((e) => wanted.has(low(e.key)) && low(e.key) !== low(project))
    .map((entry) => ({ entry, state: (inChat.includes(entry.key) ? "chat" : selected.includes(entry.key) ? "on" : "off") as ChipState }));
}

export function matching(entries: readonly ReferenceEntry[], project: string, query: string) {
  const words = low(query).split(/\s+/).filter(Boolean);
  return entries.filter((e) => low(e.key) !== low(project) && words.every((w) => low(`${e.name} ${e.role} ${e.path}`).includes(w)));
}

export function roleChoices(entries: readonly ReferenceEntry[], query: string) {
  const custom = [...new Set(entries.map((e) => e.role).filter((r) => r && !ROLES.includes(r)))].sort((a, b) => a.localeCompare(b));
  const typed = query.trim();
  const all = [...ROLES, ...custom];
  const options = all.filter((r) => low(r).includes(low(typed)));
  return { options, add: typed && typed.length <= MAX_ROLE && !all.some((r) => low(r) === low(typed)) ? typed : null };
}

export const roleTone = (role: string) => (role === "Front end" ? "fe" : role === "Back end" ? "be" : role === "Admin" ? "ad" : role ? "cu" : "no");
