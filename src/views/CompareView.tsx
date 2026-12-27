import { useCallback, useEffect, useState } from "react";
import { bakeoffFinish, bakeoffList, bakeoffOpen, bakeoffStart, workspaceProjects, type Bakeoff, type BakeRun, type Nav, type StartAgent } from "../api";
import { CheckIcon, EditorIcon } from "../components/Icons";
import { InfoTip } from "../components/InfoTip";
import { creditAmount, duration, money } from "../format";
import { AgentIcon } from "../components/Agents";
import { SearchSelect } from "../components/SearchSelect";
import { useProjectOptions } from "../features/projectOptions";

const AGENTS: [StartAgent, string][] = [["claude", "Claude Code"], ["codex", "Codex"], ["copilot", "Copilot CLI"]];
const NAME = Object.fromEntries(AGENTS) as Record<StartAgent, string>;
const STATE: Record<string, string> = { working: "Working", needs_you: "Needs you", done: "Finished", idle: "Idle", "": "Starting" };

function RunCard({ b, r, onKeep, busy }: { b: Bakeoff; r: BakeRun; onKeep: () => void; busy: boolean }) {
  const [error, setError] = useState("");
  const none = r.files === 0;
  return (
    <li className={`run run-${r.state || "starting"}`}>
      <div className="run-head">
        <strong>{NAME[r.agent]}</strong>
        <span className={`run-state run-state-${r.state || "starting"}`}>{STATE[r.state]}</span>
      </div>
      <dl className="run-stats">
        <div><dt>Changed</dt><dd>{none ? "nothing yet" : <>{r.files} file{r.files === 1 ? "" : "s"} <span className="d-plus">+{r.insertions}</span> <span className="d-minus">−{r.deletions}</span></>}</dd></div>
        <div><dt>Spent</dt><dd>{r.credits != null && r.cost === 0 ? `${creditAmount({ used: r.credits, partial: false })} cr` : r.sessions ? money(r.cost) : "—"}</dd></div>
        <div><dt>Time</dt><dd>{r.active_secs ? duration(r.active_secs * 1000) : "—"}</dd></div>
        <div><dt>Requests</dt><dd>{r.sessions ? r.requests : "—"}</dd></div>
      </dl>
      {!r.exists && <p className="muted">This folder is gone.</p>}
      {error && <p className="reply-error" role="alert">{error}</p>}
      <div className="run-actions">
        <button type="button" className="ghost" disabled={!r.exists} onClick={() => bakeoffOpen(b.id, r.agent).catch((e) => setError(String(e)))}><EditorIcon name="VS Code" />Open in VS Code</button>
        {!b.kept && <button type="button" className="primary" disabled={busy || !r.exists} onClick={onKeep}>Keep this one</button>}
      </div>
    </li>
  );
}

function Card({ b, reload }: { b: Bakeoff; reload: () => void }) {
  const [confirm, setConfirm] = useState<StartAgent | "all" | null>(null);
  const [busy, setBusy] = useState(false);
  const [merge, setMerge] = useState("");
  const [error, setError] = useState("");
  const finish = (keep: StartAgent | null) => {
    setBusy(true);
    bakeoffFinish(b.id, keep).then((m) => { setMerge(m); setConfirm(null); reload(); }).catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  return (
    <section className="card compare-card">
      <header className="compare-head">
        <div><h3>{b.task}</h3><p className="muted">{new Date(b.created).toLocaleString()} · from commit {b.base.slice(0, 7)}</p></div>
        {!b.kept && <button type="button" className="link-btn" onClick={() => setConfirm("all")}>Discard all</button>}
      </header>
      <ul className="runs">{b.runs_view.map((r) => <RunCard key={r.agent} b={b} r={r} busy={busy} onKeep={() => setConfirm(r.agent)} />)}</ul>
      {b.kept && <p className="callout">Kept {NAME[b.kept]}. To bring it into your project: <code>{merge || `git merge --no-ff jharoka/${b.id}-${b.kept}`}</code></p>}
      {confirm && (
        <div className="callout" role="alert">
          <p>{confirm === "all" ? "Remove every folder and branch this comparison made?" : `Keep ${NAME[confirm]} and remove the other folders and branches?`} Anything an agent didn't commit in a removed folder is lost.</p>
          <div className="composer-buttons">
            <button type="button" className="primary" disabled={busy} onClick={() => finish(confirm === "all" ? null : confirm)}>{confirm === "all" ? "Remove all" : "Keep and remove the rest"}</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="reply-error" role="alert">{error}</p>}
    </section>
  );
}

/** One task, two or three agents, each in its own git worktree: see which does it best, keep that one. */
export function CompareView({ prefill }: { prefill: Nav | null }) {
  const [projects, setProjects] = useState<string[]>([]);
  const [project, setProject] = useState("");
  const options = useProjectOptions(projects);
  const [task, setTask] = useState("");
  useEffect(() => { workspaceProjects().then((list) => setProjects(list.map((p) => p.name))).catch(() => {}); }, []);
  useEffect(() => {
    if (prefill?.page !== "compare") return;
    if (prefill.project) setProject(prefill.project);
    if (prefill.prompt) setTask(prefill.prompt);
  }, [prefill]);
  const [agents, setAgents] = useState<StartAgent[]>(["claude", "codex"]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [list, setList] = useState<Bakeoff[]>([]);
  const reload = useCallback(() => { bakeoffList().then(setList).catch(() => {}); }, []);
  useEffect(() => { reload(); const t = setInterval(reload, 4000); return () => clearInterval(t); }, [reload]);
  useEffect(() => { if (!project && projects.length) setProject(projects[0]); }, [projects.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = project !== "" && task.trim().length >= 10 && agents.length >= 2;
  const toggle = (a: StartAgent) => setAgents(agents.includes(a) ? agents.filter((x) => x !== a) : [...agents, a]);
  const start = () => {
    setBusy(true);
    setMessage(null);
    bakeoffStart(project, task, agents)
      .then(() => { setMessage({ ok: true, text: `Started. ${agents.length} windows opened, one per agent.` }); setTask(""); reload(); })
      .catch((e) => setMessage({ ok: false, text: String(e) }))
      .finally(() => { setBusy(false); setConfirming(false); });
  };

  return (
    <div className="compare">
      <section className="card compare-new">
        <header className="compare-title">
          <h2>Compare agents on one task</h2>
          <InfoTip label="How a comparison works">
            Each agent gets its own copy of your project (a git worktree on its own branch), all starting from the same commit. They work side by side, and this page shows what each changed, spent and how long it took. Keep the one you like; the rest are removed. Your own folder is never touched.
          </InfoTip>
        </header>
        <div className="compare-form">
          <label>Project
            <SearchSelect label="Project" placeholder="No projects yet" value={project} onChange={setProject} options={options} />
          </label>
          <label className="compare-task">The task
            <textarea rows={3} maxLength={2000} value={task} onChange={(e) => setTask(e.target.value)} placeholder="One clear task, for example: Add a dark mode toggle to the settings page and remember the choice." />
          </label>
          <div role="group" aria-label="Agents to compare">
            <span className="field-label">Agents <span className="muted">pick two or three</span></span>
            <div className="pills">
              {AGENTS.map(([id, name]) => (
                <label key={id} className="pill">
                  <input type="checkbox" className="sr-only" checked={agents.includes(id)} onChange={() => toggle(id)} />
                  <span>{agents.includes(id) && <CheckIcon size={13} />}<AgentIcon provider={id} />{name}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
        {message && <p className={message.ok ? "callout" : "callout callout-error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
        {confirming ? (
          <div className="callout" role="alert">
            <p>This creates {agents.length} folders next to <strong>{project}</strong> and opens {agents.length} agent windows. The project needs no uncommitted changes.</p>
            <div className="composer-buttons">
              <button type="button" className="primary" disabled={busy} onClick={start}>Create and start</button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="composer-buttons"><button type="button" className="primary" disabled={!ready || busy} onClick={() => setConfirming(true)}>Start the comparison</button></div>
        )}
      </section>
      {list.length === 0 ? <p className="muted compare-none">No comparisons yet. Your first one will show up here, side by side.</p> : list.map((b) => <Card key={b.id} b={b} reload={reload} />)}
    </div>
  );
}
