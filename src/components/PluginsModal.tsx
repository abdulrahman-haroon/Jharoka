import { AgentIcon } from "./Agents";
import { useCallback, useEffect, useMemo, useState } from "react";
import { claudePlugins, pluginInstall, pluginSetEnabled, pluginsAvailable, taskList, type AvailablePlugin, type Plugin } from "../api";
import { CloseIcon, PlugIcon, SearchIcon } from "./Icons";

function tags(p: Plugin): string[] {
  return [
    p.skills ? `${p.skills} skill${p.skills === 1 ? "" : "s"}` : "",
    p.commands ? `${p.commands} command${p.commands === 1 ? "" : "s"}` : "",
    p.agents ? `${p.agents} agent${p.agents === 1 ? "" : "s"}` : "",
    p.hooks ? "hooks" : "",
    p.mcp ? "tools server" : "",
  ].filter(Boolean);
}

export function PluginsModal({ onClose, onSettings }: { onClose: () => void; onSettings?: () => void }) {
  const [tab, setTab] = useState<"installed" | "add">("installed");
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [offered, setOffered] = useState<AvailablePlugin[] | null>(null);
  const [loaded, setLoaded] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const reload = useCallback(() => {
    claudePlugins().then(setPlugins).catch(() => setPlugins([]));
    pluginsAvailable().then(setOffered).catch(() => setOffered([]));
  }, []);
  useEffect(() => {
    reload();
    taskList().then((tasks) => {
      const latest = [...tasks].reverse().find((t) => t.details.plugins.length > 0 || t.session_id);
      setLoaded(latest ? latest.details.plugins : null);
    }).catch(() => setLoaded(null));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, reload]);
  useEffect(() => setQuery(""), [tab]);

  const act = async (id: string, work: Promise<string>, done: string) => {
    setBusy(id);
    setError("");
    setMessage("");
    try { await work; setMessage(done); reload(); } catch (e) { setError(String(e)); } finally { setBusy(""); }
  };

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => (plugins ?? []).filter((p) => !q || `${p.name} ${p.marketplace} ${p.description}`.toLowerCase().includes(q)), [plugins, q]);
  const shownOffered = useMemo(() => (offered ?? []).filter((p) => !q || `${p.name} ${p.marketplace} ${p.description} ${p.category}`.toLowerCase().includes(q)).slice(0, 120), [offered, q]);
  const on = plugins?.filter((p) => p.enabled).length ?? 0;

  return (
    <div className="ob-scrim" role="dialog" aria-modal="true" aria-label="Claude Code plugins" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ob-panel sh-glass pl-panel">
        <header className="pl-head">
          <span className="pl-icon" aria-hidden="true"><PlugIcon size={18} /></span>
          <div className="pl-titles">
            <h2 className="agent-label"><AgentIcon provider="claude" size={18} />Claude Code plugins</h2>
            <p>{plugins ? `${plugins.length} installed · ${on} turned on` : "Reading your plugins…"}</p>
          </div>
          <button type="button" className="vcard-x pl-x" onClick={onClose} aria-label="Close"><CloseIcon size={14} /></button>
        </header>
        <div className="pl-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "installed"} className={tab === "installed" ? "pl-tab-on" : ""} onClick={() => setTab("installed")}>Installed</button>
          <button type="button" role="tab" aria-selected={tab === "add"} className={tab === "add" ? "pl-tab-on" : ""} onClick={() => setTab("add")}>Add plugins</button>
        </div>
        <p className="pl-lead">
          {tab === "installed"
            ? "Read from Claude Code's own settings, so it matches VS Code and the terminal. Turning one on or off here changes it there too, and applies to chats you start or continue from now on. The one-line voice assistant uses none, on purpose."
            : "Plugins from the marketplaces Claude Code already knows. They can add commands, tools and hooks to your chats, so add ones you trust."}
        </p>
        <label className="pl-search">
          <SearchIcon size={14} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tab === "installed" ? "Find an installed plugin" : "Find a plugin to add"} aria-label="Search plugins" autoFocus />
        </label>
        {(message || error) && <p className={`pl-msg ${error ? "pl-msg-bad" : ""}`} role={error ? "alert" : "status"}>{error || message}</p>}
        <div className="pl-grid">
          {tab === "installed" && plugins && plugins.length === 0 && <p className="ob-note">No plugins are installed in Claude Code on this computer. Use “Add plugins”.</p>}
          {tab === "installed" && shown.map((p) => {
            const here = loaded?.some((n) => n === p.name || n.startsWith(`${p.name}@`));
            return (
              <article key={p.id} className={`pl-card ${p.enabled ? "" : "pl-card-off"}`}>
                <div className="pl-card-top">
                  <b>{p.name}</b>
                  <label className="switch" title={p.enabled ? "Turn off" : "Turn on"}>
                    <input type="checkbox" role="switch" checked={p.enabled} disabled={busy === p.id} aria-label={`${p.name} is ${p.enabled ? "on" : "off"}`} onChange={(e) => act(p.id, pluginSetEnabled(p.id, e.target.checked), `${p.name} is now ${e.target.checked ? "on" : "off"}.`)} />
                    <span aria-hidden="true" />
                  </label>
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
          {tab === "add" && offered && offered.length === 0 && <p className="ob-note">Claude Code has no marketplaces on this computer yet. Add one with <code>claude plugin marketplace add</code>, then come back.</p>}
          {tab === "add" && shownOffered.map((p) => (
            <article key={p.id} className="pl-card">
              <div className="pl-card-top">
                <b>{p.name}</b>
                {p.installed ? <span className="ob-pill ob-pill-ok">Installed</span> : <button type="button" className="sh-btn sh-pri pl-install" disabled={busy !== ""} onClick={() => act(p.id, pluginInstall(p.id), `${p.name} was installed and is on.`)}>{busy === p.id ? "Installing…" : "Install"}</button>}
              </div>
              <p className="pl-meta">{p.marketplace}{p.category ? ` · ${p.category}` : ""}</p>
              <p className="pl-desc">{p.description || "No description."}</p>
            </article>
          ))}
          {((tab === "installed" && plugins && plugins.length > 0 && shown.length === 0) || (tab === "add" && offered && offered.length > 0 && shownOffered.length === 0)) && <p className="ob-note">Nothing matches “{query}”.</p>}
        </div>
        <footer className="ob-foot">
          {onSettings ? <button type="button" className="sh-btn sh-ghost" onClick={() => { onClose(); onSettings(); }}>Open in Settings</button> : <span />}
          <span className="ob-dots" />
          <button type="button" className="sh-btn sh-pri" onClick={onClose}>Close</button>
        </footer>
      </div>
    </div>
  );
}
