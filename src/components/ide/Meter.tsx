import type { PlanLimit } from "../../api";
import { duration } from "../../format";
import { providerName } from "../Agents";

export function usageTitle(l: PlanLimit) {
  const resets = l.resets_at ? `, resets ${new Date(l.resets_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "";
  return `${providerName(l.provider)} ${l.window}${l.estimate ? ", estimate" : ""}${resets}`;
}

function timeLeft(resetsAt: string | null | undefined) {
  const ms = resetsAt ? Date.parse(resetsAt) - Date.now() : 0;
  if (ms <= 0) return "";
  const hours = Math.floor(ms / 3_600_000);
  return hours < 24 ? duration(ms) : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function Meter({ label, value, estimate, title, resetsAt, icon }: { label: string; value: number | null; estimate?: boolean; title?: string; resetsAt?: string | null; icon?: React.ReactNode }) {
  const left = timeLeft(resetsAt);
  const level = value == null ? "" : value >= 80 ? "sh-meter-high" : value >= 50 ? "sh-meter-warn" : "sh-meter-ok";
  return (
    <span className="sh-meter-row" title={title}>
      {icon}
      {label}
      <span className={`sh-meter ${level}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}><i style={{ width: `${value ?? 0}%` }} /></span>
      <b className={level.replace("sh-meter-", "sh-lvl-")}>{value == null ? "…" : `${estimate ? "~" : ""}${value}%`}</b>
      {left && <span className="sh-reset" aria-label={`resets in ${left}`}>{left}</span>}
    </span>
  );
}
