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
