import { tokens } from "../../format";

export const CONTEXT_WARN_TOKENS = 150_000;
export const CONTEXT_WINDOW_TOKENS = 200_000;

type Props = { used: number; busy: boolean; hint?: string; onCompact: () => void };

export function ContextWarning({ used, busy, hint, onCompact }: Props) {
  if (used < CONTEXT_WARN_TOKENS) return null;
  const share = Math.min(100, Math.round((used / CONTEXT_WINDOW_TOKENS) * 100));
  return (
    <div className="ck-ctxwarn" role="status">
      <span className="ck-ctxwarn-dot" aria-hidden="true" />
      <span className="ck-ctxwarn-text">
        <b>This conversation is long</b> · {tokens(used)} tokens, about {share}% of the context window. Compacting summarises the older messages so Claude stays focused and each reply costs less.
      </span>
      <button type="button" className="sh-btn" disabled={busy} onClick={onCompact} title={hint}>Compact now</button>
    </div>
  );
}
