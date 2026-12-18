import { useEffect, useRef, useState } from "react";
import { taskDecide, taskDismiss, taskSend, taskStart, taskStop, type AgentTask, type Dashboard, type TaskRequest, type TaskStatus } from "../api";
import { AlertIcon, CheckIcon, SpinIcon, StopIcon } from "../components/Icons";
import { InfoTip } from "../components/InfoTip";
import { money } from "../format";

const STATUS: Record<TaskStatus, { label: string; badge: string }> = {
  working: { label: "Working", badge: "badge-working" },
  waiting: { label: "Needs your OK", badge: "badge-needs_you" },
  idle: { label: "Ready for your next message", badge: "badge-done" },
  error: { label: "Failed", badge: "badge-needs_you" },
  stopped: { label: "Stopped", badge: "badge-idle" },
};

function Request({ taskId, r, onError }: { taskId: string; r: TaskRequest; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const answer = (allow: boolean) => {
    setBusy(true);
    taskDecide(taskId, r.request_id, allow).catch((e) => onError(String(e))).finally(() => setBusy(false));
  };
  return (
    <article className="approval" aria-label={r.summary}>
      <header className="approval-head">
        <span className="badge badge-needs_you"><AlertIcon /> {r.summary}</span>
        {r.destructive && <span className="work-danger">This can delete or overwrite files</span>}
      </header>
      <pre className="approval-summary">{r.detail}</pre>
      <div className="approval-actions work-actions">
        <button type="button" className="danger" disabled={busy} onClick={() => answer(false)}>Deny</button>
        <button type="button" className="primary" disabled={busy} onClick={() => answer(true)}>Allow once</button>
      </div>
    </article>
  );
}

function TaskCard({ t }: { t: AgentTask }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [t.items.length, t.pending.length]);
  const status = STATUS[t.status];
  const live = t.status === "working" || t.status === "waiting" || t.status === "idle";
  const run = (work: Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError("");
    work.then(done).catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const send = () => run(taskSend(t.id, message), () => setMessage(""));

  return (
    <section className="card work-task">
      <header className="work-head">
        <div>
          <h3>{t.project}</h3>
          <span className={`badge ${status.badge}`}>{t.status === "working" ? <SpinIcon /> : t.status === "idle" ? <CheckIcon /> : t.status === "stopped" ? null : <AlertIcon />}{status.label}</span>
          {t.cost_usd != null && <span className="muted work-cost">{money(t.cost_usd)} at API prices</span>}
        </div>
        {live
          ? <button type="button" className="ghost" disabled={busy} onClick={() => run(taskStop(t.id))}><StopIcon /> Stop</button>
          : <button type="button" className="link-btn" disabled={busy} onClick={() => run(taskDismiss(t.id))}>Dismiss</button>}
      </header>
      <div className="work-feed" aria-live="polite">
        {t.items.map((i, n) => <p key={n} className={`work-item work-${i.kind}`}>{i.text}</p>)}
        {t.pending.map((r) => <Request key={r.request_id} taskId={t.id} r={r} onError={setError} />)}
        <div ref={end} />
      </div>
      {t.error && <p className="reply-error" role="alert">{t.error}</p>}
      {t.files.length > 0 && (
        <details className="work-files">
          <summary>{t.files.length} file{t.files.length === 1 ? "" : "s"} changed</summary>
          <ul>{t.files.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
        </details>
      )}
      {t.status === "idle" && (
        <form className="work-reply" onSubmit={(e) => { e.preventDefault(); if (message.trim()) send(); }}>
          <textarea rows={2} maxLength={20000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Reply, or give the next step" aria-label="Your next message" />
          <button type="submit" className="primary" disabled={busy || !message.trim()}>Send</button>
        </form>
      )}
      {error && <p className="reply-error" role="alert">{error}</p>}
    </section>
  );
}

export function WorkspaceView({ data, tasks, onChange }: { data: Dashboard | null; tasks: AgentTask[]; onChange: () => void }) {
  const projects = [...new Set((data?.sessions ?? []).filter((s) => s.project && s.project !== "unknown").map((s) => s.project))];
  const [project, setProject] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (!project && projects.length) setProject(projects[0]); }, [projects.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    setBusy(true);
    setError("");
    taskStart(project, prompt)
      .then(() => { setPrompt(""); onChange(); })
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="work">
      <form className="card work-new" onSubmit={(e) => { e.preventDefault(); if (project && prompt.trim()) start(); }}>
        <header className="compare-title">
          <h2>Give Claude a task</h2>
          <InfoTip label="How tasks are kept safe">
            Claude works in the project's own folder. Changing files inside that folder happens on its own, like a normal Claude Code session. Everything else, such as running commands, deleting files or touching anything outside the folder, stops and waits for your click here.
          </InfoTip>
        </header>
        <label className="work-field">Project
          <select value={project} onChange={(e) => setProject(e.target.value)}>
            {projects.length === 0 && <option value="">No projects yet</option>}
            {projects.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="work-field">The task
          <textarea rows={4} maxLength={20000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="What should Claude do in this project?" />
        </label>
        {error && <p className="callout callout-error" role="alert">{error}</p>}
        <div className="composer-buttons">
          <button type="submit" className="primary" disabled={busy || !project || !prompt.trim()}>Start with Claude Code</button>
        </div>
      </form>
      {tasks.length === 0
        ? <p className="muted compare-none">No tasks yet. Start one above and you can watch it work here.</p>
        : [...tasks].reverse().map((t) => <TaskCard key={t.id} t={t} />)}
    </div>
  );
}
