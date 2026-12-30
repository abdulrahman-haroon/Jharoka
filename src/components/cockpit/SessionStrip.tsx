import { ListIcon, PlugIcon } from "../Icons";
import { useEffect, useState, type ReactNode } from "react";
import { ContextBadge } from "./ContextBadge";
import { tokens } from "../../format";

function CacheClock({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.ceil((until - now) / 1000);
  return (
    <span className="ck-strip-item sh-t3" title="Claude keeps this chat's prompt cached for a short while. Reply before it runs out and the history is read at the low cached price.">
      {left > 0 ? `Cache ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Cache expired: the next message costs more"}
    </span>
  );
}

type Props = {
  model: ReactNode;
  note: string;
  context: number | null;
  contextTokens: number | null;
  cacheUntil?: number;
  permission: ReactNode;
  onPlugins?: () => void;
  onHandoff?: () => void;
};

export function SessionStrip({ model, note, context, contextTokens, cacheUntil, permission, onPlugins, onHandoff }: Props) {
  return (
    <div className="ck-strip sh-s" aria-label="Session">
      <span className="ck-strip-item">
        {model}
        {note && <span className="sh-t3">{note}</span>}
      </span>
      {context != null && (
        <span className="ck-strip-item ck-strip-ctx" title="How full this chat's window is, not the whole project. The agent compacts the chat before it is completely full.">
          <ContextBadge pct={context} label="used" />
          <span>{Math.max(0, 100 - context)}% left{contextTokens ? ` · ${tokens(contextTokens)}` : ""}</span>
        </span>
      )}
      {context == null && !!contextTokens && <span className="ck-strip-item sh-t3" title="What this chat holds now. The agent compacts it by itself when it needs to.">{tokens(contextTokens)} in context</span>}
      {!!cacheUntil && <CacheClock until={cacheUntil} />}
      {permission}
      {(onHandoff || onPlugins) && (
        <span className="ck-strip-actions">
          {onHandoff && <button type="button" className="ck-strip-item ck-strip-btn" title="A short brief of this chat, to copy or to start fresh with. Uses no tokens." onClick={onHandoff}><ListIcon size={13} />Handoff</button>}
          {onPlugins && <button type="button" className="ck-strip-item ck-strip-btn" title="See, turn on or off, and add Claude Code plugins" onClick={onPlugins}><PlugIcon size={13} />Plugins</button>}
        </span>
      )}
    </div>
  );
}
