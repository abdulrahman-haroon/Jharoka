export type ModelChoice = { id: string; label: string };

export const MODEL_CHOICES: ModelChoice[] = [
  { id: "", label: "Default" },
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
  { id: "fable", label: "Fable" },
];

export function choiceFor(resolved: string): string {
  const lower = resolved.toLowerCase();
  return MODEL_CHOICES.find((m) => m.id && lower.includes(m.id))?.id ?? "";
}

export function modelName(resolved: string): string {
  if (!resolved) return "Default model";
  const match = /^claude-([a-z]+)-(\d+(?:-\d+)*)/.exec(resolved);
  if (!match) return resolved;
  return `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2].replace(/-/g, ".")}`;
}

export type Family = { id: string; label: string; hint: string; fallback: string };

export const FAMILIES: Family[] = [
  { id: "opus", label: "Opus", hint: "Most capable. For hard problems.", fallback: "claude-opus-5-5" },
  { id: "sonnet", label: "Sonnet", hint: "Balanced speed and quality.", fallback: "claude-sonnet-5-5" },
  { id: "haiku", label: "Haiku", hint: "Fastest and cheapest.", fallback: "claude-haiku-5-5" },
  { id: "fable", label: "Fable", hint: "Newest family.", fallback: "claude-fable-5-2" },
];

export type CatalogEntry = Family & { resolved: string; version: string; seen: boolean };

// "claude-sonnet-5-6-20260101" -> family "sonnet", version [5, 6]; other shapes are ignored.
function parse(id: string): { family: string; ver: number[] } | null {
  const m = /^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})?)(?!\d)/.exec(id.toLowerCase());
  return m ? { family: m[1], ver: m[2].split("-").map(Number) } : null;
}

const newer = (a: number[], b: number[]) => (a[0] - b[0] || (a[1] ?? 0) - (b[1] ?? 0)) > 0;

/**
 * Families come from the models your own sessions used (newest version of each wins), so a release
 * shows up as soon as you have used it. The aliases we pass to `claude --model` always mean the
 * latest version, so a family never seen yet is shown as "latest" instead of a guessed number.
 */
export function catalog(seen: string[]): CatalogEntry[] {
  const best = new Map<string, { id: string; ver: number[] }>();
  for (const id of seen) {
    const p = parse(id);
    if (!p) continue;
    const cur = best.get(p.family);
    if (!cur || newer(p.ver, cur.ver)) best.set(p.family, { id: `claude-${p.family}-${p.ver.join("-")}`, ver: p.ver });
  }
  const known = FAMILIES.map((f) => {
    const hit = best.get(f.id);
    const resolved = hit?.id ?? f.fallback;
    return { ...f, resolved, version: hit ? hit.ver.join(".") : "latest", seen: !!hit };
  });
  const extra = [...best].filter(([f]) => !FAMILIES.some((x) => x.id === f))
    .map(([f, hit]) => ({ id: f, label: f[0].toUpperCase() + f.slice(1), hint: "Seen in your sessions.", fallback: hit.id, resolved: hit.id, version: hit.ver.join("."), seen: true }));
  return [...known, ...extra];
}

/** Earlier versions your sessions used (the newest of each family is already in `catalog`), newest first. */
export function older(seen: string[]): { id: string; name: string }[] {
  const latest = new Set(catalog(seen).map((e) => e.resolved));
  const ids = new Map<string, number[]>();
  for (const s of seen) {
    const p = parse(s);
    if (p) ids.set(`claude-${p.family}-${p.ver.join("-")}`, p.ver);
  }
  return [...ids].filter(([id]) => !latest.has(id))
    .sort((a, b) => (newer(a[1], b[1]) ? -1 : newer(b[1], a[1]) ? 1 : a[0].localeCompare(b[0])))
    .map(([id]) => ({ id, name: modelName(id) }));
}

export const EFFORTS: { id: string; label: string; hint: string }[] = [
  { id: "", label: "Auto", hint: "Whatever Claude Code picks for the task." },
  { id: "low", label: "Low", hint: "Quick answers, little thinking." },
  { id: "medium", label: "Medium", hint: "A balance for everyday work." },
  { id: "high", label: "High", hint: "Thinks longer. Better on hard tasks." },
  { id: "xhigh", label: "Extra high", hint: "Much more thinking, slower." },
  { id: "max", label: "Max", hint: "Deepest thinking. Slowest and uses the most." },
];

export const effortName = (id: string) => EFFORTS.find((e) => e.id === id)?.label ?? id;
