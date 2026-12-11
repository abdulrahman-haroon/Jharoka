import { useState } from "react";
import { continueAfterLimit, type Session } from "../api";
import { duration } from "../format";
import { AlertIcon } from "./Icons";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const NAME: Record<string, string> = { five_hour: "5-hour limit", seven_day: "Weekly limit" };

/** The agent stopped because a usage limit ran out. Says when it comes back; Continue appears once it has. */
export function LimitNotice({ s, compact = false, onDone }: { s: Session; compact?: boolean; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const l = s.limit;
  if (!l) return null;
  const what = NAME[l.kind] ?? "Usage limit";
  const at = l.resets_at ? new Date(l.resets_at) : null;
  const left = at ? at.getTime() - Date.now() : 0;
  const go = () => {
    setBusy(true);
    setError("");
    continueAfterLimit(s.id).then(() => onDone?.()).catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  return (
    <div className={`limit-note ${l.reset ? "limit-ready" : ""} ${compact ? "limit-compact" : ""}`} role="status">
      <AlertIcon size={14} />
      <span className="limit-text">
        {l.reset ? `${what} has reset` : `${what} reached`}
        {at && <span className="limit-when">{l.reset ? ` at ${CLOCK.format(at)}` : ` · back at ${CLOCK.format(at)} (in ${duration(left)})`}</span>}
      </span>
      {l.reset && <button type="button" className="primary limit-go" disabled={busy} onClick={go} title="Resume this session where it stopped">{busy ? "Starting…" : "Continue"}</button>}
      {error && <span className="limit-err" role="alert">{error}</span>}
    </div>
  );
}
