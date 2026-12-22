import { limitLevel } from "../../features/projects";

export function ContextBadge({ pct, label = "context" }: { pct: number; label?: string }) {
  return (
    <span className={`ck-ctx ${limitLevel(pct)}`} title={`${pct}% of the chat's window is used, ${100 - pct}% is left. This is this chat only, not the whole project.`}>
      <span className="ck-ctx-bar" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${Math.min(100, pct)}%` }} /></span>
      {pct}% {label}
    </span>
  );
}
