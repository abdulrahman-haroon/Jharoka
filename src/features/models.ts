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

export function catalog(seen: string[]): CatalogEntry[] {
  return FAMILIES.map((f) => {
    const resolved = seen.find((id) => id.toLowerCase().includes(f.id)) ?? f.fallback;
    return { ...f, resolved, version: modelName(resolved).replace(/^\S+\s*/, ""), seen: resolved !== f.fallback || seen.some((id) => id.toLowerCase().includes(f.id)) };
  });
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
