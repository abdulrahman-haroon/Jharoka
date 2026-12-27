import { AgentIcon } from "./Agents";
import { useEffect, useState } from "react";
import { focusSession, mapCancel, mapProject, mapPrompt, mapTarget, type Session, type StartAgent } from "../api";
import { StatusBadge } from "./StatusBadge";
import { CheckIcon, SpinIcon } from "./Icons";

const AGENTS: [StartAgent, string, string][] = [["claude", "Claude Code", "Anthropic"], ["codex", "Codex", "OpenAI"], ["copilot", "Copilot CLI", "GitHub"]];
const KEY = (project: string) => `agentpulse.mapping.${project}`;
const STALE_AFTER_MS = 30 * 60_000;

function elapsed(since: number) {
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function MapRepo({ project, mapping, onChanged, sessions }: { project: string; mapping: boolean; onChanged: () => void; sessions: Session[] }) {
  const [agent, setAgent] = useState<StartAgent>("claude");
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const label = AGENTS.find((a) => a[0] === agent)![1];
  const stored = Number(localStorage.getItem(KEY(project))) || null;
  const startedAt = stored && now - stored < 6 * 3_600_000 ? stored : null;
  const stale = mapping && (!startedAt || now - startedAt > STALE_AFTER_MS);

  useEffect(() => {
    if (!mapping) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [mapping]);

  const guard = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const review = () => guard(async () => setTarget(await mapTarget(project)));
  const start = () =>
    guard(async () => {
      await mapProject(project, agent);
      localStorage.setItem(KEY(project), String(Date.now()));
      setCheckedAt(null);
      setTarget(null);
      onChanged();
    });
  const reset = () =>
    guard(async () => {
      await mapCancel(project);
      localStorage.removeItem(KEY(project));
      setCheckedAt(null);
      onChanged();
    });
  const check = () => {
    setCheckedAt(Date.now());
    onChanged();
  };
  const copy = () =>
    guard(async () => {
      await navigator.clipboard.writeText(await mapPrompt());
      setMessage({ ok: true, text: "Prompt copied. Paste it into any agent opened in this project's folder." });
    });

  if (mapping) {
    const running = startedAt ? sessions.filter((s) => Date.parse(s.last_active) >= startedAt - 5000).sort((a, b) => Date.parse(b.last_active) - Date.parse(a.last_active))[0] : undefined;
    const secs = startedAt ? Math.round((now - startedAt) / 1000) : 0;
    const checkedText = checkedAt ? `Checked ${now - checkedAt < 5000 ? "just now" : `${elapsed(checkedAt)} ago`}: no blueprint yet.` : null;
    return (
      <section className={`card map-card ${stale ? "map-stale" : "map-running"}`} aria-live="polite">
        <div className="map-status">
          <span className="map-spin">{stale ? <span className="map-pause" aria-hidden="true" /> : <SpinIcon size={18} />}</span>
          <div>
            <h3 className="card-title">{stale ? "A mapping run was left unfinished" : `Mapping with an agent · ${elapsed(startedAt!)}`}</h3>
            <p className="muted">
              {stale
                ? "A brief file from an earlier run is still in this folder, and no run has been started from this app for a while. Reset to remove it and start again."
                : <>The agent reads the code without changing it, then writes <code>blueprint/</code>. This page fills in by itself when it finishes.</>}
            </p>
          </div>
        </div>
        {!stale && (
          <div className={`map-live ${running?.state === "needs_you" ? "map-live-needs" : ""}`} role="status">
            {running ? (
              <>
                <StatusBadge state={running.state} />
                <span className="map-live-text">
                  {running.state === "needs_you" && <><strong>Waiting for you in the terminal.</strong> {running.message || "It asked a question or needs permission."}</>}
                  {running.state === "working" && <><strong>{running.title}</strong>{running.agents_running > 0 ? ` · ${running.agents_running} helper${running.agents_running === 1 ? "" : "s"} running` : " · reading and writing"}</>}
                  {running.state !== "working" && running.state !== "needs_you" && <><strong>The agent stopped.</strong> No <code>blueprint/</code> folder yet: check the terminal, or press Check now.</>}
                </span>
                {running.has_terminal && <button type="button" className="ghost" onClick={() => focusSession(running.id).catch(() => {})}>Show terminal</button>}
              </>
            ) : secs < 45 ? (
              <span className="map-live-text"><strong>Starting the agent…</strong> A terminal window opened. If it asks to trust this folder, answer yes there.</span>
            ) : (
              <span className="map-live-text"><strong>No session has started yet.</strong> Look at the terminal window: the agent may be waiting for you to trust the folder or approve a step. If there is no window, press “It stopped: reset” and try again.</span>
            )}
          </div>
        )}
        {!stale && <div className="map-bar" aria-hidden="true"><span /></div>}
        {checkedText && <p className="map-checked">{checkedText}</p>}
        {message && <p className={message.ok ? "callout" : "callout callout-error"} role="alert">{message.text}</p>}
        <div className="composer-buttons">
          {stale ? <button type="button" className="primary" disabled={busy} onClick={reset}>Reset and start again</button> : <button type="button" className="ghost" disabled={busy} onClick={check}>Check now</button>}
          {stale && <button type="button" className="ghost" disabled={busy} onClick={check}>Check again</button>}
          {!stale && <button type="button" className="ghost" disabled={busy} onClick={reset}>It stopped: reset</button>}
        </div>
      </section>
    );
  }

  return (
    <section className="card map-card">
      <div className="map-head">
        <h3 className="card-title">Map this repo</h3>
        <p className="muted">Your agent reads this project and writes a diagram, a stack table and decision records into <code>blueprint/</code>. Jharoka makes no AI calls itself; it runs on your own subscription.</p>
      </div>
      {target ? (
        <div className="map-confirm">
          <h4>Ready to start with {label}</h4>
          <ul className="map-facts">
            <li><CheckIcon /><span>Opens a new window in <strong className="map-path">{target}</strong></span></li>
            <li><CheckIcon /><span>Reads the code; only adds a <code>blueprint/</code> folder</span></li>
            <li><CheckIcon /><span>Asks you before running anything</span></li>
          </ul>
          <div className="composer-buttons">
            <button type="button" className="primary" disabled={busy} onClick={start}>Start mapping</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setTarget(null)}>Back</button>
          </div>
        </div>
      ) : (
        <>
          <div className="agent-cards" role="radiogroup" aria-label="Agent">
            {AGENTS.map(([id, name, maker]) => (
              <label key={id} className={`agent-card ${agent === id ? "agent-card-on" : ""}`}>
                <input type="radio" name={`map-agent-${project}`} className="sr-only" checked={agent === id} onChange={() => setAgent(id)} />
                <span className="agent-card-name agent-label"><AgentIcon provider={id} />{name}</span>
                <span className="muted">{maker}</span>
              </label>
            ))}
          </div>
          <div className="map-actions">
            <button type="button" className="primary" disabled={busy} onClick={review}>Map with {label}</button>
            <button type="button" className="link-btn" disabled={busy} onClick={copy}>Copy the prompt instead</button>
          </div>
        </>
      )}
      {message && <p className={message.ok ? "callout" : "callout callout-error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
    </section>
  );
}
