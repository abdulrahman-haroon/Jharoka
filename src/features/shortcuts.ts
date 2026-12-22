export const DEFAULT_SHORTCUTS = ["cockpit", "live", "sessions", "insights", "history", "setup"];
export const MAX_SHORTCUTS = 8;

export function normalizeShortcuts(raw: unknown, valid: readonly string[]): string[] {
  if (!Array.isArray(raw)) return DEFAULT_SHORTCUTS.filter((id) => valid.includes(id));
  const seen = new Set<string>();
  for (const id of raw) if (typeof id === "string" && id !== "home" && valid.includes(id)) seen.add(id);
  return [...seen].slice(0, MAX_SHORTCUTS);
}

export function toggleShortcut(list: readonly string[], id: string, valid: readonly string[]): string[] {
  if (list.includes(id)) return list.filter((x) => x !== id);
  return normalizeShortcuts([...list, id], valid);
}

export function moveShortcut(list: readonly string[], id: string, by: -1 | 1): string[] {
  const at = list.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}
