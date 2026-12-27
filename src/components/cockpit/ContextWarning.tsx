import { tokens } from "../../format";
import { limitLevel } from "../../features/projects";

export const CONTEXT_WARN_TOKENS = 80_000;
export const CONTEXT_WINDOW_TOKENS = 200_000;

type Props = { used: number; pct?: number | null; busy: boolean; hint?: string; onCompact: () => void; onFresh?: () => void };

export function ContextWarning({ used, pct, busy, hint, onCompact, onFresh }: Props) {
  if (used < CONTEXT_WARN_TOKENS) return null;
  const share = pct ?? Math.min(100, Math.round((used / CONTEXT_WINDOW_TOKENS) * 100));
  return (
    <div className={`ck-ctxwarn ${limitLevel(share)}`} role="status">
      <div className="ck-ctxwarn-main">
        <span className="ck-ctxwarn-title"><b>Long conversation</b><span>{tokens(used)} tokens · {share}% of the window</span></span>
        <span className="ck-ctxwarn-bar" aria-hidden="true"><i style={{ width: `${share}%` }} /></span>
        <span className="ck-ctxwarn-why sh-s">Every message re-reads all of it. {onFresh ? "Starting fresh carries over only your goal, recent requests and the last reply, and costs the least." : "Compacting summarises the older messages, so each reply costs less."}</span>
      </div>
      {onFresh && <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={onFresh} title={hint}>Start fresh</button>}
      <button type="button" className={`sh-btn${onFresh ? "" : " sh-pri"}`} disabled={busy} onClick={onCompact} title={hint}>Compact</button>
    </div>
  );
}
