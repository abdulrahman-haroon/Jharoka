import { AlertIcon, ListIcon, PlugIcon } from "../Icons";
import { contextLevel } from "../../features/contextLevel";
import { useEffect, useState, type ReactNode } from "react";
import { tokens } from "../../format";

function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function CacheClock({ until }: { until: number }) {
  const now = useNow();
  const left = Math.ceil((until - now) / 1000);
  return (
    <span className="ck-strip-item sh-t3" title="Claude keeps this chat's prompt cached for a short while. Reply before it runs out and the history is read at the low cached price.">
      {left > 0 ? `Cache ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Cache expired"}
    </span>
  );
}

function ContextNote({ used, level, cacheUntil }: { used: number; level: string; cacheUntil?: number }) {
  const now = useNow();
  const expired = !!cacheUntil && cacheUntil <= now;
  if (level === "ok" || (!expired && level !== "handoff")) return null;
  return (
    <p className={`ck-strip-note sh-s ${expired ? "ck-strip-note-warn" : ""}`} role="status">
      {expired ? `Your next message reads all ${tokens(used)} again at the higher, uncached price.` : `Every step re-reads all ${tokens(used)}. Hand off before your next task.`}
    </p>
  );
}

type Props = {
  busy: boolean;
  model: ReactNode;
  note: string;
  context: number | null;
  contextTokens: number | null;
  cacheUntil?: number;
  permission: ReactNode;
  changed?: ReactNode;
  onPlugins?: () => void;
  onHandoff?: () => void;
};

export function SessionStrip({ busy, model, note, context, contextTokens, cacheUntil, permission, changed, onPlugins, onHandoff }: Props) {
  const level = contextLevel(contextTokens ?? 0, context);
  return (
    <>
    {!busy && !!contextTokens && <ContextNote used={contextTokens} level={level} cacheUntil={cacheUntil} />}
    <div className="ck-strip sh-s" aria-label="Session">
      {(!!model || !!note) && (
        <span className="ck-strip-item">
          {model}
          {note && <span className="sh-t3">{note}</span>}
        </span>
      )}
      {!!contextTokens && (
        <span className={`ck-strip-item ck-ctx-${level}`} title={`What this chat holds now${context != null ? `, ${context}% of its window` : ""}. Every step reads all of it again.`}>
          {level !== "ok" && <AlertIcon size={13} />}
          {tokens(contextTokens)}{level === "ok" ? " in context" : level === "long" ? " · getting long" : " · hand off now"}
        </span>
      )}
      {!!cacheUntil && <CacheClock until={cacheUntil} />}
      {permission}
      {changed}
      {(onHandoff || onPlugins) && (
        <span className="ck-strip-actions">
          {onHandoff && <button type="button" className={`ck-strip-item ck-strip-btn ${level === "handoff" ? "ck-strip-now" : ""}`} title="A short brief of this chat, to copy or to start fresh with. Uses no tokens." onClick={onHandoff}><ListIcon size={13} />Handoff</button>}
          {onPlugins && <button type="button" className="ck-strip-item ck-strip-btn" title="See, turn on or off, and add Claude Code plugins" onClick={onPlugins}><PlugIcon size={13} />Plugins</button>}
        </span>
      )}
    </div>
    </>
  );
}
