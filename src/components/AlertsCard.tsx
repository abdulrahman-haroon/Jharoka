import { useState } from "react";
import type { AlertSettings } from "../api";

type Props = { alerts: AlertSettings; save: (a: AlertSettings) => Promise<void> };
type NumberKey = "stuck_minutes" | "daily_budget" | "monthly_budget" | "project_budget" | "limit_percent";

const NUMBERS: [NumberKey, string][] = [
  ["stuck_minutes", "Stuck: working with nothing new for (minutes)"],
  ["daily_budget", "Budget per day ($)"],
  ["monthly_budget", "Budget per month ($)"],
  ["project_budget", "Budget per project per day ($)"],
  ["limit_percent", "Plan limit reaches (%)"],
];

export function AlertsCard({ alerts: a, save }: Props) {
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<AlertSettings>) => {
    setError(null);
    save({ ...a, ...patch }).catch((e) => setError(String(e)));
  };

  return (
    <section className="card">
      <h2 className="card-title">Alerts and quiet hours</h2>
      <p className="muted">
        Extra notifications, also sent to your phone if phone notifications are on. 0 means off. Costs are estimates
        at API prices. Codex and Copilot sessions count as idle after 15 minutes of silence, so their stuck alert
        needs a smaller number.
      </p>
      <div className="checks">
        {NUMBERS.map(([key, label]) => (
          <label key={key} className="check-row field-row alert-num">
            <span>{label}</span>
            <input
              key={a[key]}
              className="text num"
              type="number"
              min={0}
              defaultValue={a[key]}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (value !== a[key]) update({ [key]: value });
              }}
            />
          </label>
        ))}
        <label className="check-row">
          <input type="checkbox" checked={a.weekly_digest} onChange={(e) => update({ weekly_digest: e.target.checked })} />
          Weekly digest: last week's cost, top projects and longest sessions
        </label>
        <label className="check-row">
          <input type="checkbox" checked={a.quiet_enabled} onChange={(e) => update({ quiet_enabled: e.target.checked })} />
          Quiet hours: no sound or phone alerts (desktop notifications still show)
        </label>
        {a.quiet_enabled && (
          <>
            <div className="time-row">
              <label className="check-row field-row">From <input className="text num" type="time" value={a.quiet_from} onChange={(e) => e.target.value && update({ quiet_from: e.target.value })} /></label>
              <label className="check-row field-row">to <input className="text num" type="time" value={a.quiet_to} onChange={(e) => e.target.value && update({ quiet_to: e.target.value })} /></label>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={a.quiet_allow_needs_you} onChange={(e) => update({ quiet_allow_needs_you: e.target.checked })} />
              Still alert when an agent needs you
            </label>
          </>
        )}
      </div>
      {error && <p className="reply-error" role="alert">{error}</p>}
    </section>
  );
}
