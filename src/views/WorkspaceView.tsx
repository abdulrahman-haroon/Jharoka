import { useEffect, useRef, useState } from "react";
import {
  sessionHistory, taskAllowAll, taskChanges, taskDecide, taskDismiss, taskReadAloud, taskSend, taskStart, taskStop, workspaceAddFolder, workspaceAddRoot, workspaceClone, workspaceForgetFolder, workspaceProjects, workspaceRemoveRoot, workspaceRoots,
  type AgentTask, type Changes, type Nav, type Project, type SessionRow, type TaskRequest, type TaskStatus,
} from "../api";
import { AttachmentBar, useAttachments, useImageDrop } from "../components/Attachments";
import { Diff } from "../components/Diff";
import { FilesPanel } from "../components/FilesPanel";
import { AlertIcon, CheckIcon, SpinIcon, StopIcon, VolumeIcon } from "../components/Icons";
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
        <button type="button" disabled={busy} title="Stops asking for this chat. Anything that can delete or overwrite files will still ask." onClick={() => { setBusy(true); taskAllowAll(taskId).catch((e) => onError(String(e))).finally(() => setBusy(false)); }}>Allow all in this chat</button>
        <button type="button" className="primary" disabled={busy} onClick={() => answer(true)}>Allow once</button>
      </div>
    </article>
  );
}

function ChangesView({ id }: { id: string }) {
  const [changes, setChanges] = useState<Changes | null>(null);
  const [error, setError] = useState("");
  const load = () => { setError(""); taskChanges(id).then(setChanges).catch((e) => setError(String(e))); };
  useEffect(load, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="work-changes">
      <div className="work-tools"><button type="button" className="ghost" onClick={load}>Refresh</button><span className="field-hint">Everything that differs from the last commit, including edits made before this task.</span></div>
      {error && <p className="reply-error" role="alert">{error}</p>}
      {changes && !changes.patch && changes.untracked.length === 0 && <p className="muted">No changes yet.</p>}
      {changes?.stat && <pre className="diff-stat">{changes.stat}</pre>}
      {changes?.patch && <Diff patch={changes.patch} />}
      {changes?.truncated && <p className="field-hint">The patch is shown in part. Open the project to see all of it.</p>}
      {changes && changes.untracked.length > 0 && <p className="field-hint">New files not yet tracked by git: {changes.untracked.join(", ")}</p>}
    </div>
  );
}

function TaskCard({ t }: { t: AgentTask }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const attachments = useAttachments();
  const drop = useImageDrop(attachments.add);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [t.items.length, t.pending.length]);
  const status = STATUS[t.status];
  const live = t.status === "working" || t.status === "waiting" || t.status === "idle";
  const hasReply = t.items.some((i) => i.kind === "agent");
  const run = (work: Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError("");
    work.then(done).catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const send = () => run(taskSend(t.id, message, attachments.payload), () => { setMessage(""); attachments.clear(); });

  return (
    <section className="card work-task">
      <header className="work-head">
        <div>
          <h3>{t.project}</h3>
          <span className={`badge ${status.badge}`}>{t.status === "working" ? <SpinIcon /> : t.status === "idle" ? <CheckIcon /> : t.status === "stopped" ? null : <AlertIcon />}{status.label}</span>
          {t.cost_usd != null && <span className="muted work-cost">{money(t.cost_usd)} at API prices</span>}
        </div>
        <div className="work-tools">
          {hasReply && <button type="button" className="ghost" onClick={() => run(taskReadAloud(t.id))}><VolumeIcon /> Read aloud</button>}
          <button type="button" className="ghost" aria-pressed={showChanges} onClick={() => setShowChanges(!showChanges)}>{showChanges ? "Hide changes" : "See changes"}</button>
          {live
            ? <button type="button" className="ghost" disabled={busy} onClick={() => run(taskStop(t.id))}><StopIcon /> Stop</button>
            : <button type="button" className="link-btn" disabled={busy} onClick={() => run(taskDismiss(t.id))}>Dismiss</button>}
        </div>
      </header>
      <div className="work-feed" aria-live="polite">
        {t.items.map((i, n) => <p key={n} className={`work-item work-${i.kind}`}>{i.text}</p>)}
        {t.pending.map((r) => <Request key={r.request_id} taskId={t.id} r={r} onError={setError} />)}
        <div ref={end} />
      </div>
      {t.error && <p className="reply-error" role="alert">{t.error}</p>}
      {t.files.length > 0 && (
        <details className="work-files">
          <summary>{t.files.length} file{t.files.length === 1 ? "" : "s"} changed by Claude</summary>
          <ul>{t.files.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
        </details>
      )}
      {showChanges && <ChangesView id={t.id} />}
      {t.status === "idle" && (
        <form className={`work-reply-form ${drop.over ? "drop-over" : ""}`} {...drop.handlers} onSubmit={(e) => { e.preventDefault(); if (message.trim()) send(); }}>
          <div className="work-reply">
            <textarea rows={2} maxLength={20000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Reply, or give the next step" aria-label="Your next message" />
            <button type="submit" className="primary" disabled={busy || !message.trim()}>Send</button>
          </div>
          <AttachmentBar attachments={attachments} disabled={busy} />
        </form>
      )}
      {error && <p className="reply-error" role="alert">{error}</p>}
    </section>
  );
}

export function WorkspaceView({ tasks, onChange, focus }: { tasks: AgentTask[]; onChange: () => void; focus: Nav | null }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [roots, setRoots] = useState<string[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [project, setProject] = useState("");
  const [resume, setResume] = useState("");
  const [prompt, setPrompt] = useState("");
  const [repo, setRepo] = useState("");
  const [cloning, setCloning] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attachments = useAttachments();
  const drop = useImageDrop(attachments.add);

  const reload = () => { workspaceProjects().then(setProjects).catch(() => {}); workspaceRoots().then(setRoots).catch(() => {}); };
  useEffect(reload, []);
  useEffect(() => { sessionHistory().then(setSessions).catch(() => {}); }, [project]);
  useEffect(() => {
    if (focus?.project) setProject(focus.project);
    if (focus?.prompt) setPrompt(focus.prompt);
  }, [focus]);
  const names = projects.map((p) => p.name);
  useEffect(() => { if (!names.includes(project)) setProject(names[0] ?? ""); }, [names.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setResume(""), [project]);

  const earlier = sessions.filter((s) => s.provider === "claude" && !s.saved && s.project === project).slice(0, 15);
  const added = projects.find((p) => p.name === project && p.source === "added");
  const current = projects.find((p) => p.name === project);

  const guard = (work: Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError("");
    work.then(done).catch((e) => setError(String(e))).finally(() => { setBusy(false); setCloning(false); });
  };
  const choose = (picked: { name: string } | null) => { if (picked) { reload(); setProject(picked.name); } };
  const start = () => guard(taskStart(project, prompt, resume || null, attachments.payload), () => { setPrompt(""); attachments.clear(); onChange(); });

  return (
    <div className="work">
      <form className={`card work-new ${drop.over ? "drop-over" : ""}`} {...drop.handlers} onSubmit={(e) => { e.preventDefault(); if (project && prompt.trim()) start(); }}>
        <header className="compare-title">
          <h2>Give Claude a task</h2>
          <InfoTip label="How tasks are kept safe">
            Claude works in the project's own folder. Changing files inside that folder happens on its own, like a normal Claude Code session. Everything else, such as running commands, deleting files or touching anything outside the folder, stops and waits for your click here.
          </InfoTip>
        </header>
        <div className="work-field">
          <label htmlFor="work-project">Project</label>
          <div className="work-row">
            <select id="work-project" value={project} onChange={(e) => setProject(e.target.value)}>
              {projects.length === 0 && <option value="">No projects yet</option>}
              {projects.map((p) => <option key={p.name}>{p.name}</option>)}
            </select>
            <button type="button" className="ghost" disabled={busy} onClick={() => guard(workspaceAddFolder().then(choose))}>Add a folder</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setCloning(!cloning)}>Clone from GitHub</button>
            {added && <button type="button" className="link-btn" disabled={busy} title={`Takes ${added.name} off this list. The folder stays on your computer.`} onClick={() => guard(workspaceForgetFolder(added.name).then(reload))}>Remove from list</button>}
          </div>
          {current && <span className="field-hint">{current.path}</span>}
        </div>
        {cloning && (
          <div className="work-field">
            <label htmlFor="work-repo">Repository</label>
            <div className="work-row">
              <input id="work-repo" className="text work-repo" type="text" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/name or https://github.com/owner/name" spellCheck={false} />
              <button type="button" className="primary" disabled={busy || !repo.trim()} onClick={() => guard(workspaceClone(repo).then((picked) => { choose(picked); if (picked) setRepo(""); }))}>{busy ? "Working…" : "Choose a folder and clone"}</button>
            </div>
            <span className="field-hint">You pick where it goes. Only github.com repositories are accepted, and your own Git sign-in is used for private ones.</span>
          </div>
        )}
        <details className="work-roots">
          <summary>Where Jharoka looks for projects <span className="muted">({roots.length})</span></summary>
          <p className="field-hint">Add a folder such as the one that holds all your repositories. Every git repository up to two levels inside it becomes a project, and its name works in voice commands.</p>
          <ul>
            {roots.map((r) => <li key={r}><code>{r}</code><button type="button" className="link-btn" disabled={busy} onClick={() => guard(workspaceRemoveRoot(r).then(reload))}>Remove</button></li>)}
          </ul>
          <button type="button" className="ghost" disabled={busy} onClick={() => guard(workspaceAddRoot().then(reload))}>Add a folder to search</button>
        </details>
        {earlier.length > 0 && (
          <div className="work-field">
            <label htmlFor="work-resume">Conversation</label>
            <select id="work-resume" value={resume} onChange={(e) => setResume(e.target.value)}>
              <option value="">Start a new conversation</option>
              {earlier.map((s) => <option key={s.id} value={s.id}>Continue: {s.title || s.last_prompt || s.id.slice(0, 8)}</option>)}
            </select>
          </div>
        )}
        <label className="work-field">The task
          <textarea rows={4} maxLength={20000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={resume ? "What should Claude do next?" : "What should Claude do in this project?"} />
        </label>
        <AttachmentBar attachments={attachments} disabled={busy} />
        {error && <p className="callout callout-error" role="alert">{error}</p>}
        <div className="composer-buttons">
          <button type="submit" className="primary" disabled={busy || !project || !prompt.trim()}>{resume ? "Continue with Claude Code" : "Start with Claude Code"}</button>
        </div>
      </form>
      {project && (
        <details className="card work-files-card" onToggle={(e) => setShowFiles(e.currentTarget.open)}>
          <summary><strong>Browse {project}</strong> <span className="muted">read-only</span></summary>
          {showFiles && <FilesPanel project={project} />}
        </details>
      )}
      {tasks.length === 0
        ? <p className="muted compare-none">No tasks yet. Start one above and you can watch it work here.</p>
        : [...tasks].reverse().map((t) => <TaskCard key={t.id} t={t} />)}
    </div>
  );
}
