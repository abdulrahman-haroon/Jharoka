import { tokens } from "../../format";
import { limitLevel } from "../../features/projects";
import { contextLevel } from "../../features/contextLevel";

type Props = { used: number; pct: number; busy: boolean; onCompact: () => void };

export function ContextWarning({ used, pct: share, busy, onCompact }: Props) {
  if (busy || contextLevel(used, share) === "ok") return null;
  return (
    <div className={`ck-ctxwarn ${limitLevel(share)}`} role="status">
      <div className="ck-ctxwarn-main">
        <span className="ck-ctxwarn-title"><b>Large chat</b><span>{tokens(used)} tokens · {share}% of the window</span></span>
        <span className="ck-ctxwarn-bar" aria-hidden="true"><i style={{ width: `${share}%` }} /></span>
        <span className="ck-ctxwarn-why sh-s">Your next message re-reads all of it, including every file and picture opened so far. Compacting summarises the older messages, so each reply costs less.</span>
      </div>
      <button type="button" className="sh-btn sh-pri" onClick={onCompact}>Compact</button>
    </div>
  );
}
