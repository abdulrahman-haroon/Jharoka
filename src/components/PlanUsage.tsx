import { useState } from "react";
import type { PlanLimit, Provider } from "../api";
import { duration, since } from "../format";
import { providerName } from "./Agents";

const RADIUS = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function shortWindow(window: string) {
  if (/5.?hour/i.test(window)) return "5h";
  if (/week/i.test(window)) return "wk";
  if (/month/i.test(window)) return "mo";
  return window;
}

const level = (percent: number) => (percent >= 90 ? "high" : percent >= 70 ? "mid" : "ok");

function Ring({ percent }: { percent: number }) {
  const shown = Math.max(0, Math.min(100, percent));
  return (
    <svg className="wu-ring" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <circle className="wu-track" cx="10" cy="10" r={RADIUS} />
      <circle className="wu-arc" cx="10" cy="10" r={RADIUS} strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - shown / 100)} transform="rotate(-90 10 10)" />
    </svg>
  );
}

type Props = { limits: PlanLimit[]; labels: Partial<Record<Provider, string>>; now: number };

/** One ring per plan window, grouped by agent; hovering or focusing a ring opens its details. */
export function PlanUsage({ limits, labels, now }: Props) {
  const [active, setActive] = useState<PlanLimit | null>(null);
  const providers = [...new Set(limits.map((l) => l.provider))];
  if (providers.length === 0) return null;
  const name = (p: Provider) => labels[p] ?? providerName(p);
  const percent = (l: PlanLimit) => `${l.estimate ? "~" : ""}${Math.round(l.used_percent)}%`;

  return (
    <div className="wu" aria-label="Plan usage" onMouseLeave={() => setActive(null)}>
      {providers.map((p) => (
        <div key={p} className="wu-agent">
          <span className={`wv-prov wv-prov-${p}`} aria-hidden="true" />
          <span className="wu-name">{name(p)}</span>
          {limits.filter((l) => l.provider === p).map((l) => (
            <button
              key={l.window}
              type="button"
              className={`wu-chip wu-${level(l.used_percent)} ${active === l ? "wu-on" : ""}`}
              aria-label={`${name(p)} ${l.window}: ${percent(l)} used${l.estimate ? ", estimate" : ""}`}
              onMouseEnter={() => setActive(l)}
              onFocus={() => setActive(l)}
              onBlur={() => setActive(null)}
            >
              <Ring percent={l.used_percent} />
              <span className="wu-window">{shortWindow(l.window)}</span>
              <b>{percent(l)}</b>
            </button>
          ))}
        </div>
      ))}
      {active && (
        <div className={`wu-pop wu-${level(active.used_percent)}`} role="status">
          <div className="wu-pop-head">
            <span className="wu-pop-title">{name(active.provider)} · {active.window}</span>
            <b>{percent(active)} used</b>
          </div>
          <span className="wv-meter"><i style={{ width: `${Math.max(0, Math.min(100, active.used_percent))}%` }} /></span>
          <div className="wu-pop-rows">
            {active.resets_at && (
              <span>Resets in {duration(new Date(active.resets_at).getTime() - now)} · {new Date(active.resets_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
            )}
            {active.estimate && <span>Estimate: worked out from the logs on this computer, not reported by the provider.</span>}
            {active.detail && <span>{active.detail}</span>}
            {active.as_of && <span>Updated {since(active.as_of, now)} ago</span>}
          </div>
        </div>
      )}
    </div>
  );
}
