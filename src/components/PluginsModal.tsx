import { useEffect, useMemo, useState } from "react";
import { claudePlugins, taskList, type Plugin } from "../api";
import { CheckIcon, CloseIcon, PlugIcon, SearchIcon } from "./Icons";

function tags(p: Plugin): string[] {
  return [
    p.skills ? `${p.skills} skill${p.skills === 1 ? "" : "s"}` : "",
    p.commands ? `${p.commands} command${p.commands === 1 ? "" : "s"}` : "",
    p.agents ? `${p.agents} agent${p.agents === 1 ? "" : "s"}` : "",
    p.hooks ? "hooks" : "",
    p.mcp ? "tools server" : "",
  ].filter(Boolean);
}

export function PluginsModal({ onClose, onSettings }: { onClose: () => void; onSettings: () => void }) {
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [loaded, setLoaded] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    claudePlugins().then(setPlugins).catch(() => setPlugins([]));
    taskList().then((tasks) => {
      const latest = [...tasks].reverse().find((t) => t.details.plugins.length > 0 || t.session_id);
      setLoaded(latest ? latest.details.plugins : null);
    }).catch(() => setLoaded(null));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (plugins ?? []).filter((p) => !q || `${p.name} ${p.marketplace} ${p.description}`.toLowerCase().includes(q));
  }, [plugins, query]);
  const on = plugins?.filter((p) => p.enabled).length ?? 0;
  return (
    <div className="ob-scrim" role="dialog" aria-modal="true" aria-label="Claude Code plugins" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ob-panel sh-glass pl-panel">
        <header className="pl-head">
          <span className="pl-icon" aria-hidden="true"><PlugIcon size={18} /></span>
          <div className="pl-titles">
            <h2>Claude Code plugins</h2>
            <p>{plugins ? `${plugins.length} installed · ${on} turned on` : "Reading your plugins…"}</p>
          </div>
          <button type="button" className="vcard-x pl-x" onClick={onClose} aria-label="Close"><CloseIcon size={14} /></button>
        </header>
        <p className="pl-lead">Read from Claude Code's own settings. Chats you start from Jharoka run the same Claude Code with the same settings, so plugins that are on load there too. The one-line voice assistant uses none, on purpose.</p>
        <label className="pl-search">
          <SearchIcon size={14} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a plugin" aria-label="Find a plugin" autoFocus />
        </label>
        <div className="pl-grid">
          {plugins && plugins.length === 0 && <p className="ob-note">No plugins are installed in Claude Code on this computer.</p>}
          {shown.map((p) => {
            const here = loaded?.some((n) => n === p.name || n.startsWith(`${p.name}@`));
            return (
              <article key={p.id} className={`pl-card ${p.enabled ? "" : "pl-card-off"}`}>
                <div className="pl-card-top">
                  <b>{p.name}</b>
                  <span className={`ob-status ${p.enabled ? "ob-ok" : ""}`}>{p.enabled ? <><CheckIcon size={11} /> On</> : "Off"}</span>
                </div>
                <p className="pl-meta">{p.marketplace}{p.version ? ` · ${p.version.slice(0, 12)}` : ""}</p>
                <p className="pl-desc">{p.description || "No description."}</p>
                <div className="pl-tags">
                  {tags(p).map((t) => <span key={t} className="ob-chip">{t}</span>)}
                  {p.enabled && loaded !== null && <span className={`ob-chip ${here ? "pl-here" : "ob-chip-off"}`}>{here ? "Loaded in Jharoka chats" : "Not in the last chat"}</span>}
                </div>
              </article>
            );
          })}
          {plugins && plugins.length > 0 && shown.length === 0 && <p className="ob-note">No plugin matches “{query}”.</p>}
        </div>
        <footer className="ob-foot">
          <button type="button" className="sh-btn sh-ghost" onClick={() => { onClose(); onSettings(); }}>Open in Settings</button>
          <span className="ob-dots" />
          <button type="button" className="sh-btn sh-pri" onClick={onClose}>Close</button>
        </footer>
      </div>
    </div>
  );
}
