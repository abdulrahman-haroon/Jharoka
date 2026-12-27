import { AgentIcon } from "./Agents";
import { useEffect, useState } from "react";
import { claudePlugins, taskList, type Plugin } from "../api";
import { CheckIcon } from "./Icons";

function adds(p: Plugin): string {
  const parts = [
    p.skills && `${p.skills} skill${p.skills === 1 ? "" : "s"}`,
    p.commands && `${p.commands} command${p.commands === 1 ? "" : "s"}`,
    p.agents && `${p.agents} agent${p.agents === 1 ? "" : "s"}`,
    p.hooks && "hooks",
    p.mcp && "tools server",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "nothing listed";
}

export function PluginsCard() {
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [loaded, setLoaded] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    claudePlugins().then(setPlugins).catch((e) => setError(String(e)));
    taskList().then((tasks) => {
      const latest = [...tasks].reverse().find((t) => t.details.plugins.length > 0 || t.session_id);
      setLoaded(latest ? latest.details.plugins : null);
    }).catch(() => setLoaded(null));
  }, []);
  const on = plugins?.filter((p) => p.enabled).length ?? 0;
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title agent-label"><AgentIcon provider="claude" size={16} />Claude Code plugins</h2>
        {plugins && <span className="muted">{plugins.length} installed · {on} turned on</span>}
      </div>
      <p className="muted">
        Read from Claude Code's own settings. Chats you start from Jharoka run the same Claude Code with the same settings, so the plugins that are turned on load there too.
        The one-line voice assistant does not use plugins, on purpose: it has no tools.
      </p>
      {error && <p className="reply-error" role="alert">{error}</p>}
      {plugins && plugins.length === 0 && <p className="muted">No plugins are installed in Claude Code on this computer.</p>}
      {plugins && plugins.length > 0 && (
        <ul className="plugin-list">
          {plugins.map((p) => {
            const here = loaded?.some((n) => n === p.name || n.startsWith(`${p.name}@`));
            return (
              <li key={p.id} className={p.enabled ? "" : "plugin-off"}>
                <div className="plugin-main">
                  <strong>{p.name}</strong>
                  <span className="muted">{p.marketplace}{p.version ? ` · ${p.version.slice(0, 12)}` : ""}</span>
                </div>
                {p.description && <p className="plugin-desc">{p.description}</p>}
                <div className="plugin-meta">
                  <span className="muted">Adds: {adds(p)}</span>
                  <span className={`pill ${p.enabled ? "pill-ok" : "pill-off"}`}>{p.enabled ? <><CheckIcon /> On</> : "Off"}</span>
                  {p.enabled && loaded !== null && <span className={`pill ${here ? "pill-ok" : "pill-warn"}`} title="Whether your most recent chat started from Jharoka loaded it">{here ? "Loaded in Jharoka chats" : "Not seen in the last Jharoka chat"}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {plugins && plugins.length > 0 && loaded === null && <p className="muted small">Start a chat from Jharoka and this list will show which of these plugins it actually loaded.</p>}
    </section>
  );
}
