import { useEffect, useState } from "react";
import { getSettings, taskStart, voiceHold, voiceState, workspaceProjects, type AgentTask, type Dashboard, type Project, type VoiceView } from "../api";
import { AlertIcon, CheckIcon, MicIcon, PulseIcon, SpinIcon } from "./Icons";

type Props = { data: Dashboard; tasks: AgentTask[]; onWorkspace: () => void; onLive: () => void };

const STATE_LABEL: Record<AgentTask["status"], string> = { working: "Working", waiting: "Needs your OK", idle: "Ready", error: "Failed", stopped: "Stopped" };

function lastLine(t: AgentTask) {
  const item = [...t.items].reverse().find((i) => i.kind === "tool" || i.kind === "agent");
  return item ? item.text.split("\n")[0].slice(0, 110) : "Starting…";
}

export function CommandCenter({ data, tasks, onWorkspace, onLive }: Props) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState("");
  const [prompt, setPrompt] = useState("");
  const [voiceOn, setVoiceOn] = useState(false);
  const [voice, setVoice] = useState<VoiceView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    workspaceProjects().then((list) => { setProjects(list); setProject((p) => p || list[0]?.name || ""); }).catch(() => {});
    getSettings().then((s) => setVoiceOn(s.voice.enabled)).catch(() => {});
  }, []);
  useEffect(() => {
    if (!voiceOn) return;
    const t = setInterval(() => voiceState().then(setVoice).catch(() => {}), 300);
    return () => clearInterval(t);
  }, [voiceOn]);

  const open = tasks.filter((t) => t.status === "working" || t.status === "idle");
  const waiting = tasks.filter((t) => t.status === "waiting");
  const needs = Math.max(data.needs_you, data.approvals.length);
  const busyByProject = new Map<string, { working: number; needs: number }>();
  for (const s of data.sessions) {
    const entry = busyByProject.get(s.project) ?? { working: 0, needs: 0 };
    if (s.state === "working") entry.working += 1;
    if (s.state === "needs_you") entry.needs += 1;
    busyByProject.set(s.project, entry);
  }
  const listening = voice?.phase === "listening";

  const start = () => {
    setBusy(true);
    setError("");
    taskStart(project, prompt, null)
      .then(() => { setPrompt(""); onWorkspace(); })
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <section className="card command">
      <div className="command-head">
        <span className="home-eyebrow"><PulseIcon size={14} /> Command center</span>
        <h2>{waiting.length ? `${waiting.length} ${waiting.length === 1 ? "task needs" : "tasks need"} your OK` : needs ? `${needs} ${needs === 1 ? "session needs" : "sessions need"} your attention` : open.length ? `${open.length} ${open.length === 1 ? "task is" : "tasks are"} open` : "What should your agents do?"}</h2>
      </div>

      <form className="command-form" onSubmit={(e) => { e.preventDefault(); if (project && prompt.trim()) start(); }}>
        <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}>
          {projects.length === 0 && <option value="">No projects yet</option>}
          {projects.map((p) => <option key={p.name}>{p.name}</option>)}
        </select>
        <textarea rows={2} maxLength={20000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Tell Claude what to do, or hold the talk key and say it." aria-label="Task" />
        <div className="command-buttons">
          <button type="submit" className="primary" disabled={busy || !project || !prompt.trim()}>Start with Claude</button>
          {voiceOn
            ? <button type="button" className={`ghost command-mic ${listening ? "command-mic-on" : ""}`} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); voiceHold(true).catch((err) => setError(String(err))); }} onPointerUp={() => voiceHold(false).catch(() => {})} onPointerCancel={() => voiceHold(false).catch(() => {})}><MicIcon size={16} /> {listening ? "Listening…" : "Hold to talk"}</button>
            : <span className="field-hint">Turn on voice input in Settings to talk instead.</span>}
        </div>
        {error && <p className="reply-error" role="alert">{error}</p>}
      </form>

      {waiting.length > 0 && (
        <ul className="command-list" aria-label="Waiting for you">
          {waiting.map((t) => (
            <li key={t.id}>
              <span className="badge badge-needs_you"><AlertIcon /> {t.project}</span>
              <span className="command-line">{t.pending[0]?.summary}: {t.pending[0]?.detail.split("\n")[0].slice(0, 100)}</span>
              <button type="button" className="ghost" onClick={onWorkspace}>Review</button>
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <ul className="command-list" aria-label="Open tasks">
          {open.map((t) => (
            <li key={t.id}>
              <span className={`badge ${t.status === "working" ? "badge-working" : t.status === "waiting" ? "badge-needs_you" : "badge-done"}`}>{t.status === "working" ? <SpinIcon /> : t.status === "idle" ? <CheckIcon /> : <AlertIcon />} {t.project}</span>
              <span className="command-line">{STATE_LABEL[t.status]} · {lastLine(t)}</span>
              <button type="button" className="ghost" onClick={onWorkspace}>Open</button>
            </li>
          ))}
        </ul>
      )}
      {needs > 0 && waiting.length === 0 && <button type="button" className="link-btn" onClick={onLive}>See what needs you in Live →</button>}

      {projects.length > 0 && (
        <div className="command-projects" aria-label="Projects">
          {projects.slice(0, 8).map((p) => {
            const b = busyByProject.get(p.name);
            return (
              <button key={p.name} type="button" className={`command-project ${b?.needs ? "cp-needs" : b?.working ? "cp-working" : ""}`} onClick={() => setProject(p.name)} title={p.path}>
                <strong>{p.name}</strong>
                <small>{b?.needs ? `${b.needs} needs you` : b?.working ? `${b.working} working` : "quiet"}</small>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
