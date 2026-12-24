import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { GroupPicker } from "../components/GroupTabs";
import { sessionToPhone, agentClis, taskInterrupt, taskQueue, taskSteer, taskUnqueue, availableProjectEditors, getSettings, openProjectEditor, projectBranch, saveSettings, sessionHistory, taskDismiss, taskReadAloud, taskSend, taskSetModel, taskStart, taskStop, workspaceForgetFolder, type Agent, type AgentCli, type AgentTask, type Dashboard, type Project, type ProjectEditor, type SessionRow } from "../api";
import { groupColor, type GroupInfo } from "../features/groups";
import { AgentName, providerName } from "../components/Agents";
import { PlusIcon, RefreshIcon, SearchIcon } from "../components/Icons";
import { modelName } from "../features/models";
import { CopilotModelSelect } from "../components/cockpit/CopilotModelSelect";
import { ModelSelect } from "../components/cockpit/ModelSelect";
import { PluginsModal } from "../components/PluginsModal";
import { Composer } from "../components/cockpit/Composer";
import { Inspector } from "../components/cockpit/Inspector";
import { ContextWarning, CONTEXT_WINDOW_TOKENS } from "../components/cockpit/ContextWarning";
import { SessionStrip } from "../components/cockpit/SessionStrip";
import { InfoTip } from "../components/InfoTip";
import { ContextBadge } from "../components/cockpit/ContextBadge";
import { PhoneChip } from "../components/cockpit/PhoneChip";
import { useRemote } from "../features/useRemote";
import { SessionThread, TaskThread } from "../components/cockpit/Thread";
import { busyText, claudeFiveHour, clock, isBusy, initials, limitLabel, sameProject, taskActivity, taskTitle, taskTone, type ProjectInfo, type Tone } from "../features/projects";
import type { VoiceInfo } from "../features/voice";
import { duration, since } from "../format";

export type CockpitTarget = { project: string; task: string | null; session: string | null; seq: number };
type Selection = { kind: "task"; id: string } | { kind: "session"; id: string } | { kind: "new" };

type Props = {
  target: CockpitTarget;
  data: Dashboard | null;
  tasks: AgentTask[];
  projects: ProjectInfo[];
  rawProjects: Project[];
  groups: GroupInfo[];
  group: string;
  onGroup: (key: string) => void;
  voice: VoiceInfo;
  onProject: (name: string) => void;
  onAdd: (mode: "add" | "clone" | "roots") => void;
  onChange: () => void;
  onRefresh: () => void;
  onProjectsChange: () => void;
  onTitle: (title: string) => void;
};

const INSPECTOR_KEY = "agentpulse.cockpitInspector";
const WIDTH_KEY = "agentpulse.cockpitInspectorWidth";
const RAIL_KEY = "agentpulse.cockpitRail";
/** Keep in step with the cockpit breakpoint in shell.css. */
const INSPECTOR_COVERS_BELOW = 1220;
const MIN_INSPECTOR = 320;
const DEFAULT_INSPECTOR = 392;
const RAIL_OPEN = 240;
const RAIL_CLOSED = 56;
const LIST_WIDTH = 264;
const MIN_THREAD = 420;
const where = (entrypoint: string) => (entrypoint.includes("vscode") ? "VS Code" : entrypoint === "visual-studio" ? "Visual Studio" : entrypoint === "copilot-cli" ? "another app" : "a terminal");
const STATUS_TEXT: Record<AgentTask["status"], string> = { working: "Working", waiting: "Waiting for you", idle: "Ready", error: "Failed", stopped: "Stopped" };

/** Closed at first on a window where it would cover the chat. */
function readInspector() {
  if (window.innerWidth < INSPECTOR_COVERS_BELOW) return false;
  try {
    return localStorage.getItem(INSPECTOR_KEY) !== "closed";
  } catch {
    return true;
  }
}

function readStored(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

function RunningAgents({ agents, onOpen }: { agents: Agent[]; onOpen: (a: Agent) => void }) {
  return (
    <ul className="ck-agents" aria-label="Agents working in the background">
      {agents.map((a) => (
        <li key={a.id}>
          <button type="button" className="ck-agents-row" onClick={() => onOpen(a)} title="See what this agent is doing">
            {a.running ? <span className="ck-agents-spin" aria-hidden="true" /> : <span className="sh-dot sh-done" aria-hidden="true" />}
            <span className="ck-agents-kind">{a.kind}</span>
            <span className="ck-agents-what">{a.description || "Working"}</span>
            {a.background && <span className="ck-agents-bg">background</span>}
            <span className="ck-agents-time sh-t3">{a.started ? since(a.started) : ""}</span>
            <span className="ck-agents-open sh-accent-t">View</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function RailRing({ tone }: { tone: Tone }) {
  return (
    <svg className={`ck-ring orbit-ring-${tone}`} width={42} height={42} aria-hidden="true">
      <circle className="orbit-ring-track" cx={21} cy={21} r={19.5} />
      <circle className="orbit-ring-arc" cx={21} cy={21} r={19.5} strokeDasharray={tone === "work" ? "76 47" : undefined} />
    </svg>
  );
}

export function CockpitView({ target, data, tasks, projects, rawProjects, groups, group, onGroup, voice, onProject, onAdd, onChange, onRefresh, onProjectsChange, onTitle }: Props) {
  const [sync, setSync] = useState(0);
  const remote = useRemote();
  const [phoneBusy, setPhoneBusy] = useState(false);
  const refresh = () => { setSync((n) => n + 1); onRefresh(); };
  const project = target.project || projects[0]?.name || "";
  const raw = rawProjects.find((p) => sameProject(p.name, project));
  const [sel, setSel] = useState<Selection>({ kind: "new" });
  const [history, setHistory] = useState<SessionRow[]>([]);
  const [inspector, setInspector] = useState(readInspector);
  const [error, setError] = useState("");
  const [openAgent, setOpenAgent] = useState<Agent | null>(null);
  const [newProject, setNewProject] = useState(project);
  const [newModel, setNewModel] = useState("");
  const [modelPick, setModelPick] = useState("");
  const [newEffort, setNewEffort] = useState("");
  const [newIsolate, setNewIsolate] = useState(false);
  const [newLean, setNewLean] = useState(false);
  const [newAgent, setNewAgent] = useState<"claude" | "copilot">("claude");
  // The Copilot model you picked last time is used again; Copilot Fusion until you choose otherwise.
  const [copilotModel, setCopilotModel] = useState(() => localStorage.getItem("agentpulse.copilotModel") || "fusion");
  const [clis, setClis] = useState<AgentCli[]>([]);
  useEffect(() => { agentClis().then(setClis).catch(() => {}); }, []);
  const copilotReady = clis.some((c) => c.id === "copilot" && c.installed);
  const [effortPick, setEffortPick] = useState("");
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [editorMenu, setEditorMenu] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const [editors, setEditors] = useState<ProjectEditor[]>([]);
  const [railOpen, setRailOpen] = useState(() => readStored(RAIL_KEY, "closed") === "open");
  const [railFilter, setRailFilter] = useState("");
  const [inspWidth, setInspWidth] = useState(() => Number(readStored(WIDTH_KEY, String(DEFAULT_INSPECTOR))) || DEFAULT_INSPECTOR);
  const [wide, setWide] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setBoxWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [branch, setBranch] = useState<string | null>(null);
  useEffect(() => {
    setBranch(null);
    projectBranch(project).then(setBranch).catch(() => {});
  }, [project]);

  const own = useMemo(() => tasks.filter((t) => sameProject(t.project, project)).slice().reverse(), [tasks, project]);
  const taskSessions = new Set(own.flatMap((t) => [t.session_id, t.resumed]).filter(Boolean));
  const liveElsewhere = (data?.sessions ?? []).filter((s) => sameProject(s.project, project) && isBusy(s) && !taskSessions.has(s.id));
  const liveIds = new Set(liveElsewhere.map((s) => s.id));
  const earlier = history.filter((s) => sameProject(s.project, project) && !taskSessions.has(s.id) && !liveIds.has(s.id)).slice(0, 40);

  useEffect(() => {
    setError("");
    setNewProject(project);
    if (target.task) setSel({ kind: "task", id: target.task });
    else if (target.session) setSel({ kind: "session", id: target.session });
    else {
      const mine = tasks.filter((t) => sameProject(t.project, project)).reverse();
      const busyTask = mine.find((t) => t.status === "waiting") ?? mine.find((t) => t.status === "working");
      const busySessions = (data?.sessions ?? []).filter((s) => sameProject(s.project, project) && isBusy(s) && !mine.some((t) => t.session_id === s.id));
      const busySession = busySessions.find((s) => s.state === "needs_you") ?? busySessions.find((s) => s.state === "working") ?? busySessions[0];
      const first = busyTask ?? (busySession ? null : mine.find((t) => t.status !== "stopped" && t.status !== "error"));
      setSel(busyTask ? { kind: "task", id: busyTask.id } : busySession ? { kind: "session", id: busySession.id } : first ? { kind: "task", id: first.id } : { kind: "new" });
    }
  }, [target.seq, project]);

  useEffect(() => {
    let live = true;
    const load = () => sessionHistory().then((rows) => live && setHistory(rows)).catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => { live = false; clearInterval(t); };
  }, [project]);

  const selKey = sel.kind === "new" ? "new" : `${sel.kind}:${sel.id}`;
  useEffect(() => { setModelPick(""); setEffortPick(""); }, [selKey, project]);
  useEffect(() => setOpenAgent(null), [selKey, project]);
  const task = sel.kind === "task" ? tasks.find((t) => t.id === sel.id) ?? null : null;
  // Copilot's ACP never says which model answers; its own session log does, once a reply exists.
  const copilotRowModel = task?.agent === "copilot" ? history.find((s) => s.id === task.session_id)?.model?.replace(/^copilot$/, "") || undefined : undefined;
  const copilotSeen = history.filter((s) => s.provider === "copilot").map((s) => s.model ?? "");
  const row = sel.kind === "session" ? history.find((s) => s.id === sel.id) ?? null : null;
  const [approvalsOn, setApprovalsOn] = useState(true);
  useEffect(() => { getSettings().then((s) => setApprovalsOn(s.approvals.enabled)).catch(() => {}); }, []);
  const liveSession = data?.sessions.find((s) => s.id === (task?.session_id ?? (sel.kind === "session" ? sel.id : undefined))) ?? null;
  const runningElsewhere = sel.kind === "session" && !!liveSession && isBusy(liveSession);
  const sessionProvider = row?.provider ?? liveSession?.provider ?? null;
  const sessionTitle = row ? row.marks.name || row.title || row.last_prompt || "Conversation" : liveSession?.title || "Conversation";
  const titleOf = (t: AgentTask) => (t.resumed ? history.find((r) => r.id === t.resumed) : undefined)?.marks.name || (t.resumed ? history.find((r) => r.id === t.resumed)?.title : "") || taskTitle(t);
  const title = task ? titleOf(task) : sel.kind === "session" ? sessionTitle : sel.kind === "new" ? "New task" : "";
  useEffect(() => { onTitle(title); }, [title, onTitle]);
  useEffect(() => () => onTitle(""), [onTitle]);

  const rail = railOpen ? RAIL_OPEN : RAIL_CLOSED;
  const maxInspector = Math.max(MIN_INSPECTOR, boxWidth - rail - LIST_WIDTH - MIN_THREAD);
  const insp = wide ? Math.max(MIN_INSPECTOR, Math.min(maxInspector, Math.round(boxWidth * 0.6))) : Math.max(MIN_INSPECTOR, Math.min(maxInspector, inspWidth));
  const resizeInspector = (width: number) => {
    const next = Math.max(MIN_INSPECTOR, Math.min(maxInspector, Math.round(width)));
    setWide(false);
    setInspWidth(next);
    writeStored(WIDTH_KEY, String(next));
  };
  const dragInspector = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const right = box.current?.getBoundingClientRect().right ?? 0;
    const move = (ev: PointerEvent) => resizeInspector(right - ev.clientX);
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  const nudgeInspector = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); resizeInspector(insp + 32); }
    if (e.key === "ArrowRight") { e.preventDefault(); resizeInspector(insp - 32); }
  };
  const toggleRail = () => {
    const next = !railOpen;
    setRailOpen(next);
    writeStored(RAIL_KEY, next ? "open" : "closed");
  };
  const byGroup = (list: ProjectInfo[]) => groups.length < 2 ? list : groups.flatMap((g) => list.filter((p) => p.group === g.key));
  const inGroup = group ? projects.filter((p) => p.group === group || sameProject(p.name, project)) : projects;
  const shownProjects = byGroup(railFilter.trim() ? inGroup.filter((p) => p.name.toLowerCase().includes(railFilter.trim().toLowerCase())) : inGroup);
  const toggleInspector = () => {
    const next = !inspector;
    setInspector(next);
    try { localStorage.setItem(INSPECTOR_KEY, next ? "open" : "closed"); } catch { return; }
  };
  const commands = task?.commands.length ? task.commands : own.find((t) => t.commands.length)?.commands ?? tasks.find((t) => t.commands.length)?.commands ?? [];
  const startTask = (name: string, text: string, resume: string | null, images: Parameters<typeof taskStart>[3]) =>
    taskStart(name, text, resume, images, (sel.kind === "new" && newAgent === "copilot" ? copilotModel.trim() : sel.kind === "new" ? newModel : modelPick) || null, (sel.kind === "new" ? newEffort : effortPick) || null, sel.kind === "new" && newIsolate && !resume, sel.kind === "new" && newLean && !resume && newAgent === "claude", (resume ? row?.provider === "copilot" || task?.agent === "copilot" : sel.kind === "new" && newAgent === "copilot") ? "copilot" : "claude").then((id) => {
      onChange();
      if (!sameProject(name, project)) onProject(name);
      setSel({ kind: "task", id });
      return id;
    });
  const liveTask = !!task && (task.status === "working" || task.status === "waiting" || task.status === "idle");
  const pickModel = (id: string) => {
    if (!id) return;
    if (liveTask && task) {
      setError("");
      taskSetModel(task.id, id).then(onChange).catch((e) => setError(String(e)));
    } else setModelPick(id);
  };
  const run = (work: Promise<unknown>) => { setError(""); work.then(onChange).catch((e) => setError(String(e))); };
  const showEditors = () => {
    if (editorMenu) { setEditorMenu(false); return; }
    setEditorMenu(true);
    setEditorBusy(true);
    setError("");
    availableProjectEditors().then(setEditors).catch((e) => { setEditorMenu(false); setError(String(e)); }).finally(() => setEditorBusy(false));
  };
  const openEditor = (id: string) => {
    setEditorBusy(true);
    setError("");
    openProjectEditor(project, id).then(() => setEditorMenu(false)).catch((e) => setError(String(e))).finally(() => setEditorBusy(false));
  };
  const five = data ? claudeFiveHour(data.limits) : null;
  const week = data?.limits.find((l) => l.provider === "claude" && /week/i.test(l.window));
  const live = task && (task.status === "working" || task.status === "waiting");
  const resumable = row && !row.saved && (row.provider === "claude" || (row.provider === "copilot" && copilotReady && row.entrypoint !== "visual-studio"));

  return (
    <div ref={box} className={`cockpit ${inspector ? "" : "cockpit-no-insp"} ${railOpen ? "cockpit-rail-open" : ""}`} style={{ "--ck-rail": `${rail}px`, "--ck-insp": `${insp}px` } as React.CSSProperties}>
      <nav className={`ck-rail ${railOpen ? "ck-rail-open" : ""}`} aria-label="Projects">
        <div className="ck-rail-top">
        <div className="ck-rail-head">
        <button type="button" className="sh-icon-btn ck-rail-toggle" onClick={toggleRail} aria-expanded={railOpen} aria-label={railOpen ? "Collapse the project list" : "Show project names"} title={railOpen ? "Collapse" : "Show project names"}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={railOpen ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} /></svg>
        </button>
        {railOpen && <button type="button" className="sh-btn ck-rail-add" onClick={() => onAdd("add")} title="Add a folder or clone a repository"><PlusIcon size={14} />Add or clone</button>}
        </div>
        {!railOpen && (
          <button type="button" className="ck-pj ck-pj-add" onClick={() => onAdd("add")} aria-label="Add or clone a project" title="Add or clone a project">
            <span className="ck-pj-disc"><PlusIcon size={14} /></span>
          </button>
        )}
        {railOpen && (
          <div className="ck-rail-find">
            <label className="ck-rail-filter">
              <SearchIcon size={13} />
              <input value={railFilter} onChange={(e) => setRailFilter(e.target.value)} placeholder="Find a project" aria-label="Find a project" />
            </label>
            <GroupPicker groups={groups} value={group} total={projects.length} onChange={onGroup} />
          </div>
        )}
        </div>
        {shownProjects.map((p, i) => (
          <Fragment key={p.name}>
          {groups.length > 1 && (i === 0 || shownProjects[i - 1].group !== p.group) && (railOpen ? <p className="ck-grp"><i className="gt-dot" style={{ background: groupColor(p.group) }} aria-hidden="true" />{groups.find((g) => g.key === p.group)?.label}</p> : <hr className="ck-grp-line" />)}
          <button type="button" className={`ck-pj ${sameProject(p.name, project) ? "ck-pj-on" : ""}`} onClick={() => onProject(p.name)} aria-label={`${p.name}: ${p.sub}`} aria-current={sameProject(p.name, project) ? "true" : undefined} title={`${p.name} · ${p.sub}`}>
            <span className="ck-pj-disc">
              {initials(p.name)}
              {p.tone !== "idle" && <RailRing tone={p.tone} />}
              {p.pending > 0 && <span className="orbit-badge">{p.pending}</span>}
            </span>
            {railOpen && (
              <span className="ck-pj-text">
                <span className="ck-pj-name">{p.name}</span>
                <span className={`ck-pj-sub ${p.tone === "need" ? "orbit-sub-need" : ""}`}>{p.sub}</span>
              </span>
            )}
          </button>
          </Fragment>
        ))}
        {railOpen && shownProjects.length === 0 && <p className="sh-s sh-t3 ck-rail-none">No project matches.</p>}
      </nav>

      <aside className="ck-list" aria-label="Conversations">
        <div className="ck-list-head">
          <div className="ck-title-row">
            <h1 className="ck-project" title={project}>{project || "No project"}</h1>
            <button type="button" className="sh-refresh" onClick={refresh} aria-label="Refresh conversations" title="Reload conversations and projects now"><RefreshIcon size={15} /></button>
          </div>
          {raw && <div className="ck-path sh-mono" title={raw.path}>{raw.path}{branch ? ` · ${branch}` : ""}</div>}
          <div className="ck-list-btns">
            <button type="button" className="sh-btn sh-pri" disabled={!project} onClick={() => setSel({ kind: "new" })}>New task</button>
          </div>
          <div className="ck-editor" onKeyDown={(e) => { if (e.key === "Escape") setEditorMenu(false); }}>
            <button type="button" className="sh-btn ck-editor-toggle" disabled={!raw} aria-expanded={editorMenu} aria-controls="ck-editors" title="Open the project in an installed editor; the selected conversation may not open automatically" onClick={showEditors}>Open in…</button>
            {editorMenu && <div id="ck-editors" className="ck-editor-menu sh-glass" role="group" aria-label="Installed editors">
              {editorBusy ? <span className="sh-s sh-t3">Please wait…</span> : editors.length === 0 ? <span className="sh-s sh-t3">No supported editors found. Check your PATH or Start Menu shortcuts.</span> : editors.map((editor) => (
                <button key={editor.id} type="button" className="sh-btn" onClick={() => openEditor(editor.id)}>{editor.name}</button>
              ))}
              {!editorBusy && editors.length > 0 && <span className="sh-s sh-t3">Some installations may not appear.</span>}
            </div>}
          </div>
          {raw?.source === "added" && <button type="button" className="sh-link ck-forget" title="The folder stays on your computer" onClick={() => { workspaceForgetFolder(raw.name).then(onProjectsChange).catch((e) => setError(String(e))); }}>Remove from list</button>}
        </div>
        <div className="ck-list-scroll">
          <h2 className="sh-cap ck-grp">Active</h2>
          {own.length === 0 && liveElsewhere.length === 0 && <p className="ck-none sh-s sh-t3">Nothing is running in this project.</p>}
          {liveElsewhere.map((s) => (
            <button key={s.id} type="button" className={`ck-conv ${sel.kind === "session" && sel.id === s.id ? "ck-conv-on" : ""}`} aria-current={sel.kind === "session" && sel.id === s.id ? "true" : undefined} onClick={() => setSel({ kind: "session", id: s.id })}>
              <span className={`sh-dot sh-${s.state === "needs_you" ? "need" : "work"}`} aria-hidden="true" />
              <span className="ck-conv-title">{s.title || "Conversation"}</span>
              <span className="ck-conv-time">{since(s.state_since ?? s.last_active)}</span>
              <span className="ck-conv-meta"><AgentName provider={s.provider} /> · {busyText(s)} in {where(s.entrypoint)}</span>
            </button>
          ))}
          {own.map((t) => (
            <button key={t.id} type="button" className={`ck-conv ${sel.kind === "task" && sel.id === t.id ? "ck-conv-on" : ""}`} aria-current={sel.kind === "task" && sel.id === t.id ? "true" : undefined} onClick={() => setSel({ kind: "task", id: t.id })}>
              <span className={`sh-dot sh-${taskTone(t.status)}`} aria-hidden="true" />
              <span className="ck-conv-title">{titleOf(t)}</span>
              <span className="ck-conv-time">{since(t.started)}</span>
              <span className="ck-conv-meta"><AgentName provider={t.agent === "copilot" ? "copilot" : "claude"} /> · {taskActivity(t)}</span>
            </button>
          ))}
          <h2 className="sh-cap ck-grp">Earlier</h2>
          {earlier.length === 0 && <p className="ck-none sh-s sh-t3">No earlier conversations.</p>}
          {earlier.map((s) => (
            <button key={s.id} type="button" className={`ck-conv ${sel.kind === "session" && sel.id === s.id ? "ck-conv-on" : ""}`} aria-current={sel.kind === "session" && sel.id === s.id ? "true" : undefined} onClick={() => setSel({ kind: "session", id: s.id })}>
              <span className="sh-dot sh-idle" aria-hidden="true" />
              <span className="ck-conv-title">{s.marks.name || s.title || s.last_prompt || "Untitled"}</span>
              <span className="ck-conv-time">{since(s.last_active)}</span>
              <span className="ck-conv-meta"><AgentName provider={s.provider} /> · {s.saved ? "saved copy" : `${duration(s.active_secs * 1000)} active`}</span>
            </button>
          ))}
        </div>
        <div className="ck-list-foot">
          {five && (
            <div className="ck-usage">
              <div className="ck-usage-row sh-s"><span className="sh-t2">Claude · {five.window}</span><span className="sh-t3">{limitLabel(five)}</span></div>
              <span className="orbit-track"><i style={{ width: `${Math.max(0, Math.min(100, five.used_percent))}%` }} /></span>
              <div className="sh-s sh-t3">{five.resets_at ? `Resets ${clock(five.resets_at)}` : five.estimate ? "Estimate" : ""}{week ? ` · week ${limitLabel(week)}` : ""}</div>
            </div>
          )}
          <button type="button" className="sh-link" onClick={() => onAdd("roots")}>Where Jharoka looks for projects</button>
        </div>
      </aside>

      <main className="ck-thread" aria-label={title || "Conversation"}>
        <header className="ck-head">
          <h2 className="ck-title" title={title}>{title}</h2>
          {task && <span className={`ck-state ck-state-${taskTone(task.status)} sh-s`}><span className={`sh-dot sh-${taskTone(task.status)}`} aria-hidden="true" />{STATUS_TEXT[task.status]}</span>}
          {sel.kind === "session" && runningElsewhere && liveSession && <span className="ck-state ck-state-work sh-s"><span className="sh-dot sh-work" aria-hidden="true" />{liveSession.state === "needs_you" ? "Waiting for you" : liveSession.state === "working" ? "Working" : "Agents working"} in {where(liveSession.entrypoint)} · live view</span>}
          {row && !runningElsewhere && <span className="ck-state sh-s sh-t3">Read only{resumable ? " · reply to continue it" : ""}</span>}
          <span className="sh-grow" />
          {sel.kind === "task" && task && task.agent !== "copilot" && (
            <PhoneChip remote={!!task.session_id && remote.has(task.session_id)} inApp canMove={task.status === "idle" && !!task.session_id} busy={phoneBusy} onMove={() => { setPhoneBusy(true); setError(""); taskDismiss(task.id).then(() => sessionToPhone(task.session_id as string)).then(() => setSel({ kind: "new" })).then(onChange).catch((e) => setError(String(e))).finally(() => setPhoneBusy(false)); }} />
          )}
          {sel.kind === "session" && row && row.provider === "claude" && (
            <PhoneChip remote={remote.has(row.id)} inApp={false} canMove={!runningElsewhere && !row.saved && row.entrypoint !== "visual-studio"} busy={phoneBusy} onMove={() => { setPhoneBusy(true); setError(""); sessionToPhone(row.id).catch((e) => setError(String(e))).finally(() => setPhoneBusy(false)); }} />
          )}
          {task && <span className="sh-s ck-meta ck-meta-bright">{task.agent === "copilot" ? `Copilot · ${copilotRowModel ?? "model shown after the first reply"}` : modelName(task.model)}{task.context_pct != null && <ContextBadge pct={task.context_pct} />}{task.compacted && task.context_pct == null && <span className="sh-t2">Compacted · size shows after your next message</span>}{(task.status === "working" || task.status === "waiting") && <span>{duration(Date.now() - Date.parse(task.started))}</span>}</span>}
          {sel.kind === "session" && sessionProvider && <span className="sh-s sh-t3 ck-meta">{providerName(sessionProvider)}{(row?.model ?? liveSession?.model) ? ` · ${modelName(row?.model ?? liveSession?.model ?? "")}` : ""}</span>}
          {sel.kind === "session" && sessionProvider && liveSession?.context_pct != null && <span className="sh-s ck-meta ck-meta-bright"><ContextBadge pct={liveSession.context_pct} /></span>}
          {task && !live && <button type="button" className="sh-btn sh-ghost" title="Closes this live chat window. The conversation is kept: find it under Earlier and continue it any time." onClick={() => run(taskDismiss(task.id).then(() => setSel({ kind: "new" })))}>Close chat</button>}
          <button type="button" className={`sh-icon-btn ck-insp-toggle ${inspector ? "ck-insp-toggle-on" : ""}`} onClick={toggleInspector} aria-pressed={inspector} aria-label={inspector ? "Hide inspector" : "Show inspector"} title={inspector ? "Hide inspector" : "Show inspector"}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M15 4v16" /></svg>
          </button>
        </header>

        {sel.kind === "new" && (
          <div className="ck-feed ck-new">
            <div className="ck-new-inner">
              <div className="ck-new-orb" aria-hidden="true" />
              <h2 className="ck-new-title">What should Claude do?</h2>
              <p className="sh-t2">Claude works in the project's own folder. Edits inside it happen on their own; commands and anything outside wait for your OK here.</p>
              <div className="ck-new-row">
                <label className="ck-new-field">
                  <span className="sh-cap">Project</span>
                  <select className="sh-input" value={newProject} onChange={(e) => setNewProject(e.target.value)}>
                    {projects.length === 0 && <option value="">No projects yet</option>}
                    {projects.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                  </select>
                </label>
                {copilotReady && (
                  <label className="ck-new-field">
                    <span className="sh-cap">Agent</span>
                    <select className="sh-input" value={newAgent} onChange={(e) => { setNewAgent(e.target.value === "copilot" ? "copilot" : "claude"); setNewEffort(""); }}>
                      <option value="claude">Claude Code</option>
                      <option value="copilot">GitHub Copilot (preview)</option>
                    </select>
                  </label>
                )}
                {newAgent === "copilot" && <label className="ck-new-field">
                  <span className="sh-cap">Copilot model</span>
                  <CopilotModelSelect value={copilotModel} seen={copilotSeen} effort={newEffort} onEffort={setNewEffort} onPick={(m) => { setCopilotModel(m); localStorage.setItem("agentpulse.copilotModel", m); }} />
                </label>}
                {newAgent === "claude" && <label className="ck-new-field">
                  <span className="sh-cap">Model and effort</span>
                  <ModelSelect model="" picked={newModel} allowDefault effort={newEffort} pickedEffort={newEffort} onPick={setNewModel} onEffort={setNewEffort} />
                </label>}
                <div className="ck-new-field ck-new-check">
                  <label>
                    <input type="checkbox" checked={newIsolate} onChange={(e) => setNewIsolate(e.target.checked)} />
                    <span>Work in an isolated copy</span>
                  </label>
                  <InfoTip label="About isolated copies">
                    The agent works in a separate copy of your project on its own Git branch, in a folder next to your project. Your real files don't change until you review the result and press Accept and merge, and Discard throws the copy away. Needs a Git project with nothing uncommitted.
                  </InfoTip>
                </div>
                {newAgent === "claude" && (
                  <div className="ck-new-field ck-new-check">
                    <label>
                      <input type="checkbox" checked={newLean} onChange={(e) => setNewLean(e.target.checked)} />
                      <span>Lean start (fewer tokens, no MCP tools or skills)</span>
                    </label>
                    <InfoTip label="About the lean start">
                      Starts the chat without MCP tools (such as Canva or Adobe), skills and slash commands. The chat then begins with about half as much text to read (in one test 41K tokens down to 20K), and that is read again on every message, so each message costs less. Leave it off when you need those tools.
                    </InfoTip>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {task && <TaskThread t={task} onChange={onChange} onError={setError} />}
        {sel.kind === "session" && liveSession && liveSession.agents.length > 0 && !openAgent && (runningElsewhere || liveSession.agents.some((a) => a.running)) && <RunningAgents agents={liveSession.agents.slice(0, 6)} onOpen={setOpenAgent} />}
        {sel.kind === "session" && openAgent && (
          <div className="ck-agent-bar">
            <button type="button" className="sh-btn sh-ghost" onClick={() => setOpenAgent(null)}>← Back to the conversation</button>
            <span className="ck-agents-kind">{openAgent.kind}</span>
            <span className="ck-agents-what">{openAgent.description || "Sub-agent"}</span>
            <span className="sh-s sh-t3">{(liveSession?.agents.find((a) => a.id === openAgent.id) ?? openAgent).running ? "working now" : "finished"}</span>
          </div>
        )}
        {sel.kind === "session" && sessionProvider && openAgent && <SessionThread key={openAgent.id} id={sel.id} provider={sessionProvider} running={(liveSession?.agents.find((a) => a.id === openAgent.id) ?? openAgent).running} agent={openAgent.id} />}
        {sel.kind === "session" && sessionProvider && !openAgent && <SessionThread key={`${sel.id}:${sync}`} id={sel.id} provider={sessionProvider} running={runningElsewhere} />}
        {sel.kind === "session" && !sessionProvider && <div className="ck-feed"><p className="sh-s sh-t3 ck-center">Loading…</p></div>}
        {sel.kind === "task" && !task && <div className="ck-feed"><p className="sh-s sh-t3 ck-center">Opening the task…</p></div>}

        {error && <p className="sh-error ck-err" role="alert">{error}<button type="button" className="sh-link" onClick={() => setError("")}>Dismiss</button></p>}

        <div className="ck-compose-wrap">
          {sel.kind === "new" && (
            <Composer key={`new-${project}`} imageKey={`new:${project}`} label="The task" placeholder={newProject ? `Ask Claude in ${newProject} to …` : "Add a project first"} canSend={!!newProject} working={false} commands={commands} voice={voice} sendLabel="Start" autoFocus onError={setError}
              onSend={(text, images) => startTask(newProject, text, null, images)} />
          )}
          {task && <ContextWarning used={task.context_tokens} busy={!(task.status === "idle" || ((task.status === "error" || task.status === "stopped") && !!task.session_id))} hint={live ? "Available when Claude has finished" : undefined} onCompact={() => (task.status === "idle" ? run(taskSend(task.id, "/compact", []).then(onChange)) : run(startTask(task.project, "/compact", task.session_id, [])))} />}
          {row && resumable && row.provider === "claude" && !runningElsewhere && liveSession?.context_pct != null && <ContextWarning used={Math.round((liveSession.context_pct / 100) * CONTEXT_WINDOW_TOKENS)} busy={false} onCompact={() => run(startTask(project, "/compact", row.id, []))} />}
          {task && task.agent === "copilot" && task.status === "idle" && !!task.session_id && <div className="ck-strip sh-s" aria-label="Session"><span className="ck-strip-item" title="Copilot fixes the model when a chat starts, so a new choice restarts this chat on the same conversation when you send your next message"><CopilotModelSelect was={copilotRowModel ?? ""} value={modelPick} seen={copilotSeen} effort={effortPick} onEffort={setEffortPick} onPick={setModelPick} /><span className="sh-t3">{modelPick ? "restarts the chat on your next message" : copilotRowModel ?? "Copilot's default"}</span></span></div>}
          {task && task.agent === "claude" && <SessionStrip model={task.model} picked={liveTask ? "" : modelPick} context={task.context_pct} contextTokens={task.context_tokens} mode={task.details.permission_mode} applies={liveTask ? "now" : "next"} effort={task.effort} pickedEffort={liveTask ? "" : effortPick} effortLocked={liveTask} onPick={pickModel} onEffort={setEffortPick} onPlugins={() => setPluginsOpen(true)} />}
          {row && resumable && row.provider === "copilot" && !runningElsewhere && <div className="ck-strip sh-s" aria-label="Session"><span className="ck-strip-item" title="Used when you continue this conversation"><CopilotModelSelect was={row.model && row.model !== "copilot" ? row.model : ""} value={modelPick} seen={copilotSeen} effort={effortPick} onEffort={setEffortPick} onPick={setModelPick} /><span className="sh-t3">{modelPick ? "when you continue" : row.model && row.model !== "copilot" ? row.model : "Copilot's default"}</span></span>{liveSession?.context_pct != null && <span className="ck-strip-item ck-strip-ctx" title="How full this chat's window is."><ContextBadge pct={liveSession.context_pct} label="used" /><span>{Math.max(0, 100 - liveSession.context_pct)}% left</span></span>}<span className="ck-strip-item" title="Copilot decides what to ask about">Asks before commands</span></div>}
          {row && resumable && row.provider === "claude" && !runningElsewhere && <SessionStrip model={row.model} picked={modelPick} context={liveSession?.context_pct ?? null} contextTokens={null} mode="default" applies="next" pickedEffort={effortPick} onPick={pickModel} onEffort={setEffortPick} onPlugins={() => setPluginsOpen(true)} />}
          {task && (
            <Composer key={task.id} imageKey={task.id} label="Your next message" voice={voice} commands={commands} onError={setError}
              placeholder={task.status === "idle" ? "Reply, or give the next step" : task.status === "waiting" ? `${task.agent === "copilot" ? "Copilot" : "Claude"} is waiting for your answer above` : live ? `${task.agent === "copilot" ? "Copilot" : "Claude"} is working. Enter steers it now, Ctrl+Enter queues the message for later.` : task.session_id ? "Continue this conversation" : "This task can't be continued"}
              canSend={task.status === "idle" || ((task.status === "error" || task.status === "stopped") && !!task.session_id)}
              working={!!live}
              queued={task.queued}
              onQueue={(text, images) => taskQueue(task.id, text, images).then(onChange)}
              onSteer={task.status === "working" && task.agent === "claude" ? (text, images) => taskSteer(task.id, text, images).then(onChange) : undefined}
              onInterrupt={live && task.agent === "claude" ? () => run(taskInterrupt(task.id)) : undefined}
              onUnqueue={(i) => run(taskUnqueue(task.id, i))}
              onStop={() => run(taskStop(task.id))}
              onReadAloud={task.items.some((i) => i.kind === "agent") ? () => run(taskReadAloud(task.id)) : undefined}
              onSend={(text, images) => (task.status === "idle" ? (task.agent === "copilot" && modelPick && task.session_id ? taskDismiss(task.id).then(() => startTask(task.project, text, task.session_id, images)) : taskSend(task.id, text, images).then(onChange)) : startTask(task.project, text, task.session_id, images))} />
          )}
          {sel.kind === "session" && runningElsewhere && liveSession && liveSession.state !== "needs_you" && isBusy(liveSession) && (
            <div className="ck-working sh-s" role="status" aria-live="polite">
              <span className="ck-wave" aria-hidden="true"><i /><i /><i /></span>
              <b>{liveSession.state === "working" ? "Working…" : busyText(liveSession)}</b>
              <span className="sh-t3">in {where(liveSession.entrypoint)}{liveSession.state_since ? ` · for ${duration(Date.now() - Date.parse(liveSession.state_since))}` : ""}</span>
            </div>
          )}
          {sel.kind === "session" && runningElsewhere && liveSession?.state === "needs_you" && sessionProvider === "claude" && (
            <div className="ck-readonly sh-s sh-t3">
              <p>Claude is waiting for your answer in {where(liveSession.entrypoint)}. Its Allow / Deny prompt is shown there, so Jharoka can't answer it from here.</p>
              <p>{approvalsOn ? "Approvals are on, so new permission requests from terminal chats appear in Jharoka first. This one was already waiting in the terminal before that, or it is a question rather than a permission." : "Turn on approvals and the permission requests from terminal chats will appear in Jharoka first, with Allow and Deny."}</p>
              {!approvalsOn && <button type="button" className="sh-btn" onClick={() => { getSettings().then((s) => saveSettings({ ...s, approvals: { ...s.approvals, enabled: true } })).then((s) => setApprovalsOn(s.approvals.enabled)).catch((e) => setError(String(e))); }}>Turn on approvals</button>}
            </div>
          )}
          {sel.kind === "session" && runningElsewhere && liveSession?.state === "needs_you" && sessionProvider !== "claude" && <p className="ck-readonly sh-s sh-t3">{providerName(sessionProvider ?? liveSession.provider)} is waiting for your answer in its original app.</p>}
          {sel.kind === "session" && runningElsewhere && liveSession && <p className="ck-readonly sh-s sh-t3">This conversation is running in {where(liveSession.entrypoint)} right now, so Jharoka shows it live and can't send to it. {sessionProvider === "claude" ? "You can continue it here once it finishes." : "Use its original app to reply; the editor buttons open the project, not necessarily this chat."}</p>}
          {row && !runningElsewhere && (resumable
            ? <Composer key={row.id} imageKey={`row:${row.id}`} label="Continue this conversation" placeholder={`Continue this conversation with ${row.provider === "copilot" ? "Copilot" : "Claude"}`} canSend working={false} commands={commands} voice={voice} sendLabel="Continue" onError={setError}
                onSend={(text, images) => startTask(project, text, row.id, images)} />
            : <p className="ck-readonly sh-s sh-t3">{row.saved ? "Only a saved copy of this conversation is left, so it can't be continued." : `${providerName(row.provider)} conversations are read-only here. Use the original app to reply; the editor buttons open the project, not necessarily this chat.`}</p>)}
        </div>
      </main>

      {inspector && (
        <>
          <div className="ck-resizer" role="separator" aria-orientation="vertical" aria-label="Resize the inspector" aria-valuenow={insp} aria-valuemin={MIN_INSPECTOR} aria-valuemax={maxInspector} tabIndex={0} onPointerDown={dragInspector} onKeyDown={nudgeInspector} onDoubleClick={() => setWide((w) => !w)} style={{ right: insp - 3 }} />
          <Inspector project={project} task={task} row={row} live={liveSession} wide={wide} picked={liveTask ? "" : modelPick} canSwitchNow={liveTask} onPickModel={pickModel} onWide={() => setWide((w) => !w)} onClose={toggleInspector} />
        </>
      )}
      {pluginsOpen && <PluginsModal onClose={() => setPluginsOpen(false)} />}
    </div>
  );
}
