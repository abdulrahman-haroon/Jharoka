import { createPortal } from "react-dom";
import { ChatTitle } from "../components/cockpit/ChatTitle";
import { markedId, useMarks } from "../features/marks";
import { useEffect, useMemo, useRef, useState } from "react";
import { sessionToPhone, taskRemote, agentClis, taskInterrupt, taskQueue, taskSteer, taskUnqueue, getSettings, projectBranch, saveSettings, sessionHistory, taskDismiss, taskReadAloud, taskSend, taskSetModel, taskStart, type TaskAgent, taskStop, workspaceForgetFolder, type Agent, type AgentCli, type AgentTask, type Dashboard, type Project, type Session, type SessionRow  } from "../api";
import { AgentIcon, AgentName, providerName } from "../components/Agents";
import { ChevronIcon, RefreshIcon, SearchIcon, EditorIcon, InfoIcon, ClockIcon, CloseIcon } from "../components/Icons";
import { ProjectTree } from "../components/ide/ProjectTree";
import type { ChatTab } from "../components/ide/Tabs";
import type { GroupInfo } from "../features/groups";
import { Logo } from "../components/Logo";
import { effortName, modelName } from "../features/models";
import { CopilotModelSelect } from "../components/cockpit/CopilotModelSelect";
import { ModelSelect } from "../components/cockpit/ModelSelect";
import { PluginsModal } from "../components/PluginsModal";
import { Composer } from "../components/cockpit/Composer";
import { useStudioAsk } from "../components/studio/useStudioAsk";
import type { Run } from "../components/RunPicker";
import { HandoffPanel } from "../components/SessionPanels";
import { Inspector } from "../components/cockpit/Inspector";
import { ChangedButton, useProjectChanges } from "../components/ProjectChanges";
import { ContextWarning } from "../components/cockpit/ContextWarning";
import { PermissionSelect } from "../components/cockpit/PermissionSelect";
import { SessionStrip } from "../components/cockpit/SessionStrip";
import { InfoTip } from "../components/InfoTip";
import { ContextBadge } from "../components/cockpit/ContextBadge";
import { PhoneChip } from "../components/cockpit/PhoneChip";
import { useRemote } from "../features/useRemote";
import { useResize } from "../features/useResize";
import { SessionThread, TaskThread } from "../components/cockpit/Thread";
import { busyText, isBusy, sameProject, taskActivity, taskTitle, taskTone, type ProjectInfo } from "../features/projects";
import type { VoiceInfo } from "../features/voice";
import { duration, since, tokens } from "../format";
import { SearchSelect } from "../components/SearchSelect";
import { NO_PROJECT, useChatOptions } from "../features/projectOptions";
import { localChoice, useLocalModels } from "../features/localModels";
import { LocalMissing } from "../components/LocalMissing";

export type CockpitTarget = { project: string; task: string | null; session: string | null; fresh?: boolean; seq: number };
type Selection = { kind: "task"; id: string } | { kind: "session"; id: string } | { kind: "new" };

type Props = {
  target: CockpitTarget;
  data: Dashboard | null;
  tasks: AgentTask[];
  projects: ProjectInfo[];
  rawProjects: Project[];
  groups: GroupInfo[];
  onChat: (project: string, target: { task?: string; session?: string; fresh?: boolean }) => void;
  voice: VoiceInfo;
  onAdd: (mode: "add" | "clone" | "roots") => void;
  onChange: () => void;
  onRefresh: () => void;
  onProjectsChange: () => void;
  onSelected: (tab: ChatTab | null) => void;
  side?: React.ReactNode;
  lead?: React.ReactNode;
  draftKey?: string;
};

const INSPECTOR_KEY = "agentpulse.cockpitInspector";
const WIDTH_KEY = "agentpulse.cockpitInspectorWidth";
/** Keep in step with the cockpit breakpoint in shell.css. */
const INSPECTOR_COVERS_BELOW = 1220;
const MIN_INSPECTOR = 360;
const DEFAULT_INSPECTOR = 420;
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

const COMMANDS_KEY = "agentpulse.commands";

function savedCommands(agent: string): { commands: string[]; help: Record<string, string> } {
  try {
    const found = JSON.parse(localStorage.getItem(`${COMMANDS_KEY}.${agent}`) ?? "null");
    if (Array.isArray(found?.commands)) return { commands: found.commands, help: found.help ?? {} };
  } catch {}
  return { commands: [], help: {} };
}

function RunningCard({ agents, total, commands, onOpen }: { agents: Agent[]; total: number; commands: Session["background"]; onOpen?: (a: Agent) => void }) {
  const [open, setOpen] = useState(false);
  const running = agents.filter((a) => a.running);
  const spin = <span className="ck-agents-spin" aria-hidden="true" />;
  const done = <span className="sh-dot sh-done" aria-hidden="true" />;
  return (
    <section className="ck-agents" aria-label="Running in this chat">
      <button type="button" className="ck-agents-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {running.length || commands.length ? spin : done}
        {agents.length > 0 && <span className="ck-agents-kind">{total} sub-agent{total === 1 ? "" : "s"}</span>}
        {commands.length > 0 && <span className="ck-agents-kind">{commands.length} background task{commands.length === 1 ? "" : "s"}</span>}
        <ChevronIcon size={13} up={open} />
      </button>
      {open && <div className="ck-agents-body">
        {agents.length > 0 && <>
          <p className="sh-cap">Sub-agents · {running.length ? `${running.length} running` : "all done"}</p>
          <ul>
            {[...running, ...agents.filter((a) => !a.running)].map((a) => (
              <li key={a.id}>
                <button type="button" className="ck-agents-row" disabled={!onOpen} onClick={() => onOpen?.(a)} title={onOpen ? "See what this agent is doing" : "This agent does not keep a separate log to open"}>
                  {a.running ? spin : done}
                  <span className="ck-agents-kind">{a.kind}</span>
                  <span className="ck-agents-what">{a.description || "Working"}</span>
                  {a.background && <span className="ck-agents-bg">background</span>}
                  <span className="ck-agents-time sh-t3">{a.started ? since(a.started) : ""}</span>
                  {onOpen && <span className="ck-agents-open sh-accent-t">View</span>}
                </button>
              </li>
            ))}
          </ul>
          {total > agents.length && <p className="sh-s sh-t3">and {total - agents.length} earlier</p>}
        </>}
        {commands.length > 0 && <>
          <p className="sh-cap">Background tasks</p>
          <ul>
            {commands.map((c, i) => (
              <li key={i} className="ck-agents-row">
                {spin}
                <span className="ck-agents-what" title={c.label}>{c.label}</span>
                <span className="ck-agents-time sh-t3">{since(c.started)}</span>
              </li>
            ))}
          </ul>
        </>}
      </div>}
    </section>
  );
}

const OPEN_ELSEWHERE_MS = 30 * 60_000;

export function CockpitView({ target, data, tasks, projects, rawProjects, groups, onChat, voice, onAdd, onChange, onRefresh, onProjectsChange, onSelected, side, lead, draftKey }: Props) {
  const [sync, setSync] = useState(0);
  const remote = useRemote();
  const [phoneBusy, setPhoneBusy] = useState(false);
  const refresh = () => { setSync((n) => n + 1); onRefresh(); };
  const project = target.project || projects[0]?.name || "";
  const raw = rawProjects.find((p) => sameProject(p.name, project));
  const [sel, setSel] = useState<Selection>({ kind: "new" });
  const [applied, setApplied] = useState(-1);
  const [history, setHistory] = useState<SessionRow[]>([]);
  const [inspector, setInspector] = useState(() => !side && readInspector());
  const [error, setError] = useState("");
  const [openAgent, setOpenAgent] = useState<Agent | null>(null);
  const [newProject, setNewProject] = useState(project);
  const [newModel, setNewModel] = useState("");
  const [modelPick, setModelPick] = useState("");
  const [codexModel, setCodexModel] = useState(() => localStorage.getItem("agentpulse.codexModel") || "");
  const [newEffort, setNewEffort] = useState("");
  const [newIsolate, setNewIsolate] = useState(false);
  const [newLean, setNewLean] = useState(false);
  const [newAgent, setNewAgent] = useState<TaskAgent>("claude");
  // The Copilot model you picked last time is used again; Copilot Fusion until you choose otherwise.
  const [copilotModel, setCopilotModel] = useState(() => localStorage.getItem("agentpulse.copilotModel") || "fusion");
  const [clis, setClis] = useState<AgentCli[]>([]);
  useEffect(() => { agentClis().then(setClis).catch(() => {}); }, []);
  const copilotReady = clis.some((c) => c.id === "copilot" && c.installed);
  const codexReady = clis.some((c) => c.id === "codex" && c.installed);
  const [effortPick, setEffortPick] = useState("");
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [briefFor, setBriefFor] = useState("");
  const [projWidth, projHandle] = useResize("agentpulse.projectsWidth", 220, 180, 420, "left");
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

  const projectOptions = useChatOptions(projects.map((p) => p.name));
  const localModels = useLocalModels();
  const local = localChoice(newAgent, newModel, localModels);
  const [needModel, setNeedModel] = useState(false);
  const [find, setFind] = useState("");
  useEffect(() => setFind(""), [project]);
  const needle = find.trim().toLowerCase();
  const matches = (...words: (string | undefined | null)[]) => !needle || words.join(" ").toLowerCase().includes(needle);
  const own = useMemo(() => tasks.filter((t) => sameProject(t.project, project)).slice().reverse(), [tasks, project]);
  const taskSessions = new Set(own.flatMap((t) => [t.session_id, t.resumed]).filter(Boolean));
  const liveElsewhere = (data?.sessions ?? []).filter((s) => sameProject(s.project, project) && (isBusy(s) || s.background.length > 0) && !taskSessions.has(s.id));
  const liveIds = new Set(liveElsewhere.map((s) => s.id));
  const marks = useMarks();
  const pinnedFirst = (id: string) => Number(!!marks[id]?.pinned);
  const earlier = history.filter((s) => sameProject(s.project, project) && !taskSessions.has(s.id) && !liveIds.has(s.id) && matches(marks[s.id]?.name, s.title, s.last_prompt, s.provider, s.marks.tags.join(" "))).sort((a, b) => pinnedFirst(b.id) - pinnedFirst(a.id)).slice(0, 40);

  useEffect(() => {
    setError("");
    setNewProject(project);
    setApplied(target.seq);
    if (target.task) setSel({ kind: "task", id: target.task });
    else if (target.session) setSel({ kind: "session", id: target.session });
    else if (target.fresh) setSel({ kind: "new" });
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
  }, [project, marks]);

  const selKey = sel.kind === "new" ? "new" : `${sel.kind}:${sel.id}`;
  useEffect(() => { setModelPick(""); setEffortPick(""); }, [selKey, project]);
  useEffect(() => setOpenAgent(null), [selKey, project]);
  const task = sel.kind === "task" ? tasks.find((t) => t.id === sel.id) ?? null : null;
  // Copilot's ACP never says which model answers; its own session log does, once a reply exists.
  const copilotRowModel = task?.agent === "copilot" ? history.find((s) => s.id === task.session_id)?.model?.replace(/^copilot$/, "") || undefined : undefined;
  const copilotSeen = history.filter((s) => s.provider === "copilot").map((s) => s.model ?? "");
  const row = sel.kind === "session" ? history.find((s) => s.id === sel.id) ?? null : null;
  const [approvalsOn, setApprovalsOn] = useState(true);
  const projectChanges = useProjectChanges(task);
  const [showChanges, setShowChanges] = useState(0);
  useEffect(() => { getSettings().then((s) => setApprovalsOn(s.approvals.enabled)).catch(() => {}); }, []);
  const liveSession = data?.sessions.find((s) => s.id === (task?.session_id ?? (sel.kind === "session" ? sel.id : undefined))) ?? null;
  const runningElsewhere = sel.kind === "session" && !!liveSession && isBusy(liveSession);
  const sessionProvider = row?.provider ?? liveSession?.provider ?? null;
  const nameOf = (...ids: (string | null | undefined)[]) => marks[markedId(marks, ids) ?? ""]?.name;
  const sessionTitle = nameOf(sel.kind === "session" ? sel.id : null) || (row ? row.title || row.last_prompt || "Conversation" : liveSession?.title || "Conversation");
  const titleOf = (t: AgentTask) => nameOf(t.session_id, t.resumed) || (t.resumed ? history.find((r) => r.id === t.resumed)?.title : "") || taskTitle(t);
  const title = task ? titleOf(task) : sel.kind === "session" ? sessionTitle : sel.kind === "new" ? "New task" : "";
  const openTask = sel.kind === "task" ? sel.id : null;
  const openSession = sel.kind === "session" ? sel.id : null;
  const tabSession = openSession ?? task?.resumed ?? task?.session_id ?? null;
  useEffect(() => {
    if (applied !== target.seq || (openTask && !task)) return;
    onSelected(project ? { project, task: openTask, session: tabSession, title, agent: task?.agent ?? sessionProvider ?? undefined } : null);
  }, [applied, target.seq, project, openTask, openSession, tabSession, title, task, sessionProvider, onSelected]);
  useEffect(() => () => onSelected(null), [onSelected]);

  const maxInspector = Math.max(MIN_INSPECTOR, boxWidth - projWidth - MIN_THREAD);
  const insp = wide ? Math.max(MIN_INSPECTOR, Math.min(maxInspector, Math.round((boxWidth - projWidth) * 0.6))) : Math.max(MIN_INSPECTOR, Math.min(maxInspector, inspWidth));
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
  const toggleInspector = () => {
    const next = !inspector;
    setInspector(next);
    if (side) return;
    try { localStorage.setItem(INSPECTOR_KEY, next ? "open" : "closed"); } catch { return; }
  };
  const menuAgent = task?.agent ?? row?.provider ?? (local.name ? "local" : newAgent);
  const listing = task?.commands.length ? task : [...own, ...tasks].find((t) => t.agent === menuAgent && t.commands.length);
  const menu = listing ? { commands: listing.commands, help: listing.help } : savedCommands(menuAgent);
  const { commands, help } = menu;
  useEffect(() => { if (listing) localStorage.setItem(`${COMMANDS_KEY}.${menuAgent}`, JSON.stringify(menu)); }, [menuAgent, listing?.commands.join()]);
  const details = lead ? "Changes, cost, plugins and past chats" : "Past chats and details";
  const studio = useStudioAsk();
  useEffect(() => studio.cancelQuick, [project, JSON.stringify(sel)]);
  const startTask = (name: string, text: string, resume: string | null, images: Parameters<typeof taskStart>[3], tools: string[] | null = null, plain = false, as?: TaskAgent | "local", picked?: { model: string; effort: string }, refs: string[] = []) => {
    const fresh = sel.kind === "new" && !as;
    const previous = as ?? row?.provider ?? task?.agent ?? "claude";
    const agent: TaskAgent = resume || as ? (previous === "local" ? "claude" : previous) : fresh ? newAgent : "claude";
    const usual = as === "local" ? `local:${localModels[0]}` : as === "copilot" ? copilotModel.trim() : as === "codex" ? codexModel : "";
    const chosen = picked ? picked.model : fresh ? (agent === "copilot" ? copilotModel.trim() : agent === "codex" ? codexModel : newModel) : as && !resume ? usual : modelPick;
    const effort = picked ? picked.effort : fresh ? newEffort : as && !resume ? "" : effortPick;
    return taskStart(name, text, resume, images, chosen || null, effort || null, fresh && newIsolate && !resume, fresh && newLean && !resume && agent === "claude", agent, tools, plain, refs).then((id) => {
      onChange();
      if (!sameProject(name, project)) onChat(name, { task: id });
      else setSel({ kind: "task", id });
      return id;
    });
  };
  const startFresh = (name: string, brief: string, next: Run) => {
    setBriefFor("");
    const carried = brief.replace(/^# Handoff: /, "Continuing: ").replace("Check the current state of the files before continuing.", "").trim();
    return startTask(name, `${carried}\n\nDo not run anything yet: reply with one line, then wait for my next request.`, null, [], null, false, next.agent, next).catch((e) => setError(String(e)));
  };
  const latest = useRef(startTask);
  latest.current = startTask;
  const runFields = (
    <>
      <label className="ck-new-field">
        <span className="sh-cap">Agent</span>
        <SearchSelect className="sh-input" label="Agent" value={local.value} onChange={(v) => { setNeedModel(v === "local" && local.empty); setNewAgent(local.pick(v, setNewModel) as TaskAgent); setNewEffort(""); }} options={[{ value: "claude", label: "Claude Code", icon: <AgentIcon provider="claude" /> }, ...(codexReady ? [{ value: "codex", label: "Codex (preview)", icon: <AgentIcon provider="codex" /> }] : []), ...(copilotReady ? [{ value: "copilot", label: "GitHub Copilot (preview)", icon: <AgentIcon provider="copilot" /> }] : []), ...local.ids.map((id) => ({ value: id, label: "Local model", icon: <AgentIcon provider="local" /> }))]} />
      </label>
      {needModel && local.empty && <LocalMissing />}
      {newAgent === "copilot" && <div className="ck-new-field">
        <span className="sh-cap">Copilot model</span>
        <CopilotModelSelect value={copilotModel} seen={copilotSeen} effort={newEffort} onEffort={setNewEffort} onPick={(m) => { setCopilotModel(m); localStorage.setItem("agentpulse.copilotModel", m); }} />
      </div>}
      {newAgent === "codex" && <div className="ck-new-field">
        <span className="sh-cap">Model and effort</span>
        <CopilotModelSelect agent="codex" value={codexModel} seen={[]} effort={newEffort} onEffort={setNewEffort} onPick={(m) => { setCodexModel(m); localStorage.setItem("agentpulse.codexModel", m); }} />
      </div>}
      {newAgent === "claude" && <div className="ck-new-field">
        <span className="sh-cap">Model and effort</span>
        <ModelSelect model="" picked={newModel} allowDefault local effort={newEffort} pickedEffort={newEffort} onPick={setNewModel} onEffort={setNewEffort} />
      </div>}
    </>
  );
  const startNew = (text: string, images: Parameters<typeof taskStart>[3], refs: string[]) =>
    studio.ask({ project: newProject, text, go: (tools, plain, better) => latest.current(newProject, better ?? text, null, images, newLean && newAgent === "claude" ? null : tools, plain, undefined, undefined, refs) });
  const restart = useRef(false);
  restart.current = !!modelPick || (!!effortPick && task?.agent !== "claude");
  const followUp = (chat: AgentTask, text: string, images: Parameters<typeof taskStart>[3], refs: string[]) => {
    const session = chat.session_id;
    const again = (words: string, tools: string[] | null = null) => taskDismiss(chat.id).then(() => latest.current(chat.project, words, session, images, tools, false, chat.agent, undefined, [...new Set([...chat.refs, ...refs])]));
    const send = (words = text) => (restart.current && session ? again(words) : taskSend(chat.id, words, images, refs).then(onChange).then(() => chat.id));
    if (!session) return send();
    return studio.ask({
      project: chat.project, text, session, loaded: chat.workflow?.tools ?? [], context: chat.context_tokens,
      go: (tools, _plain, better, changed) => ((tools && chat.agent === "claude") || changed ? again(better ?? text, tools) : send(better)),
    });
  };
  const continueChat = (name: string, text: string, session: string, images: Parameters<typeof taskStart>[3], refs: string[], context = 0) =>
    studio.ask({ project: name, text, session, loaded: [], context, go: (tools, _plain, better) => latest.current(name, better ?? text, session, images, tools, false, undefined, undefined, refs) });
  const liveTask = !!task && (task.status === "working" || task.status === "waiting" || task.status === "idle");
  const pickModel = (id: string) => {
    if (!id) return;
    if (task && liveTask && task.agent === "claude" && !id.startsWith("local:")) {
      setModelPick("");
      setError("");
      taskSetModel(task.id, id).then(onChange).catch((e) => setError(String(e)));
    } else setModelPick(task?.agent === "local" && id === `local:${task.model}` ? "" : id);
  };
  const run = (work: Promise<unknown>) => { setError(""); work.then(onChange).catch((e) => setError(String(e))); };
  const live = task && (task.status === "working" || task.status === "waiting");
  const resumable = row && !row.saved && (row.provider === "claude" || row.provider === "local" || (row.provider === "codex" && codexReady) || (row.provider === "copilot" && copilotReady && row.entrypoint !== "visual-studio"));

  const chatAgent = task ? task.agent : row && resumable && !runningElsewhere ? row.provider : null;
  const chatModel = (task ? task.model : row?.model) ?? "";
  const chatSession = task ? task.session_id : row?.id;
  const heldTokens = task?.context_tokens || history.find((s) => s.id === chatSession)?.context_tokens || null;
  const copilotWas = task ? copilotRowModel ?? "" : chatModel === "copilot" ? "" : chatModel;
  const lockedEffort = liveTask && chatAgent === "claude";
  const modelControl = chatAgent === "codex" || chatAgent === "copilot"
    ? <CopilotModelSelect agent={chatAgent} was={chatAgent === "copilot" ? copilotWas : chatModel} value={modelPick} seen={chatAgent === "copilot" ? copilotSeen : []} effort={effortPick} onEffort={setEffortPick} onPick={setModelPick} />
    : <ModelSelect model={chatAgent === "local" ? "" : chatModel} picked={modelPick || (chatAgent === "local" && chatModel ? `local:${chatModel}` : "")} local effort={task?.effort} pickedEffort={lockedEffort ? "" : effortPick} effortNote={lockedEffort ? "Effort is set when a chat starts or is continued." : undefined} onPick={pickModel} onEffort={lockedEffort ? undefined : setEffortPick} />;
  const modelNote = !modelPick && !effortPick ? "" : chatAgent === "local" && modelPick && !modelPick.startsWith("local:") ? "your next message sends this chat to Anthropic" : task ? "applies to your next message" : "when you continue";
  const permission = chatAgent === "local"
    ? <span className="ck-strip-item" title="A chat on a local model always asks first and never leaves this computer">{(task?.project ?? row?.project) === NO_PROJECT ? "On this computer · no web search, files or commands" : "On this computer · no web search · always asks first"}</span>
    : <PermissionSelect key={task?.id ?? "next"} task={task} onDone={onChange} onError={setError} />;
  const chatRuns = (
    <>
      <span className="sh-cap">Model and effort</span>
      {modelControl}
      {modelNote && <span className="sh-s sh-t3">{modelNote}</span>}
      <span className="sh-cap">Permissions</span>
      {permission}
      {!!task?.context_tokens && <p className="sh-s sh-t3">This chat holds {tokens(task.context_tokens)} tokens{task.context_pct != null ? `, ${task.context_pct}% of its window` : ""}.</p>}
    </>
  );

  const headAgent = task?.agent ?? (sel.kind === "session" ? sessionProvider : null);

  const chats = (
    <div className="ck-list" aria-label="Conversations">
        <div className="ck-list-head">
          <div className="ck-title-row">
            <h1 className="ck-project" title={project}>{project || "No project"}</h1>
            <button type="button" className="sh-refresh" onClick={refresh} aria-label="Refresh conversations" title="Reload conversations and projects now"><RefreshIcon size={15} /></button>
          </div>
          {raw && <div className="ck-path sh-mono" title={raw.path}>{raw.path}{branch ? ` · ${branch}` : ""}</div>}
          {raw?.source === "added" && <button type="button" className="sh-link ck-forget" title="The folder stays on your computer" onClick={() => { workspaceForgetFolder(raw.name).then(onProjectsChange).catch((e) => setError(String(e))); }}>Remove from list</button>}
        </div>
        <div className="ck-find">
          <SearchIcon size={13} />
          <input type="search" aria-label="Search chats" placeholder="Search chats in this project" value={find} spellCheck={false} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setFind(""); }} />
        </div>
        <div className="ck-list-scroll">
          <h2 className="sh-cap ck-grp">Active</h2>
          {!needle && own.length === 0 && liveElsewhere.length === 0 && <p className="ck-none sh-s sh-t3">Nothing is running in this project.</p>}
          {liveElsewhere.filter((s) => matches(s.title, s.provider)).map((s) => (
            <button key={s.id} type="button" className={`ck-conv ${sel.kind === "session" && sel.id === s.id ? "ck-conv-on" : ""}`} aria-current={sel.kind === "session" && sel.id === s.id ? "true" : undefined} onClick={() => onChat(project, { session: s.id })}>
              <span className={`sh-dot sh-${s.state === "needs_you" ? "need" : "work"}`} aria-hidden="true" />
              <span className="ck-conv-title">{s.title || "Conversation"}</span>
              <span className="ck-conv-time">{since(s.state_since ?? s.last_active)}</span>
              <span className="ck-conv-meta"><AgentName provider={s.provider} /> · {isBusy(s) ? busyText(s) : `${s.background.length} background task${s.background.length === 1 ? "" : "s"}`} in <EditorIcon name={where(s.entrypoint)} size={12} /> {where(s.entrypoint)}</span>
            </button>
          ))}
          {own.filter((t) => matches(titleOf(t), t.agent)).map((t) => (
            <button key={t.id} type="button" className={`ck-conv ${sel.kind === "task" && sel.id === t.id ? "ck-conv-on" : ""}`} aria-current={sel.kind === "task" && sel.id === t.id ? "true" : undefined} onClick={() => onChat(project, { task: t.id })}>
              <span className={`sh-dot sh-${taskTone(t.status)}`} aria-hidden="true" />
              <span className="ck-conv-title">{titleOf(t)}</span>
              <span className="ck-conv-time">{since(t.started)}</span>
              <span className="ck-conv-meta"><AgentName provider={t.agent} /> · {taskActivity(t)}</span>
            </button>
          ))}
          <h2 className="sh-cap ck-grp">Earlier</h2>
          {earlier.length === 0 && <p className="ck-none sh-s sh-t3">{needle ? "No earlier chat matches. Sessions can search inside chats." : "No earlier conversations."}</p>}
          {earlier.map((s) => (
            <button key={s.id} type="button" className={`ck-conv ${sel.kind === "session" && sel.id === s.id ? "ck-conv-on" : ""}`} aria-current={sel.kind === "session" && sel.id === s.id ? "true" : undefined} onClick={() => onChat(project, { session: s.id })}>
              <span className="sh-dot sh-idle" aria-hidden="true" />
              <span className="ck-conv-title">{marks[s.id]?.name || s.title || s.last_prompt || "Untitled"}</span>
              <span className="ck-conv-time">{since(s.last_active)}</span>
              <span className="ck-conv-meta"><AgentName provider={s.provider} /> · {s.saved ? "saved copy" : `${duration(s.active_secs * 1000)} active`}</span>
            </button>
          ))}
        </div>
    </div>
  );

  return (
    <div ref={box} className={`cockpit ${side ? "cockpit-side" : inspector ? "" : "cockpit-no-insp"}`} style={{ "--ck-insp": `${insp}px`, "--ck-proj": `${projWidth}px` } as React.CSSProperties}>
      {!side && <>
      <div className="ck-resizer ck-resizer-proj" aria-label="Resize the project list" style={{ left: projWidth - 3 }} {...projHandle} />
      <div className="ck-projects">
        <ProjectTree
          projects={projects}
          groups={groups}
          tasks={tasks}
          sessions={data?.sessions ?? []}
          active={{ project, task: openTask, session: tabSession }}
          onProject={(name) => onChat(name, { fresh: true })}
          onChat={onChat}
          onAdd={() => onAdd("add")}
          onRefresh={refresh}
        />
        <div className="ck-list-foot">
          <button type="button" className="sh-link" onClick={() => onAdd("roots")}>Where Jharoka looks for projects</button>
        </div>
      </div>
      </>}
      <main className="ck-thread" aria-label={title || "Conversation"}>
        <header className="ck-head">
          {lead}
          {headAgent && <span className={`ck-agent-badge ck-agent-${headAgent}`} title={`This chat runs on ${providerName(headAgent)}`}><AgentIcon provider={headAgent} size={12} />{headAgent === "local" ? "Local" : providerName(headAgent)}</span>}
          <ChatTitle id={markedId(marks, task ? [task.session_id, task.resumed] : [openSession])} title={title} onError={setError} />
          {task && <span className={`ck-state ck-state-${taskTone(task.status)} sh-s`}><span className={`sh-dot sh-${taskTone(task.status)}`} aria-hidden="true" />{STATUS_TEXT[task.status]}</span>}
          {sel.kind === "session" && runningElsewhere && liveSession && <span className="ck-state ck-state-live ck-state-work sh-s"><span className="sh-dot sh-work" aria-hidden="true" />{liveSession.state === "needs_you" ? "Waiting for you" : liveSession.state === "working" ? "Working" : "Agents working"} in <EditorIcon name={where(liveSession.entrypoint)} size={12} />{where(liveSession.entrypoint)} · live view</span>}
          {row && !runningElsewhere && <span className="ck-state sh-s sh-t3">Read only{resumable ? " · reply to continue it" : ""}</span>}
          <span className="sh-grow" />
          {sel.kind === "task" && task && task.agent === "claude" && (
            <PhoneChip remote={task.remote} canMove={false} busy={phoneBusy || task.status === "stopped" || task.status === "error"} onMove={() => {}} onToggle={(on) => { setError(""); run(taskRemote(task.id, on)); }} />
          )}
          {sel.kind === "session" && row && row.provider === "claude" && (
            <PhoneChip remote={remote.has(row.id)} canMove={!runningElsewhere && !row.saved && row.entrypoint !== "visual-studio"} busy={phoneBusy} onMove={() => { setPhoneBusy(true); setError(""); sessionToPhone(row.id).catch((e) => setError(String(e))).finally(() => setPhoneBusy(false)); }} />
          )}
          {task && <span className="sh-s ck-meta ck-meta-bright">{task.agent === "copilot" ? `Copilot · ${copilotRowModel ?? "model shown after the first reply"}` : task.agent === "codex" ? `Codex · ${task.model || "model shown after the first reply"}` : modelName(task.model)}{task.agent !== "local" && ` · ${effortName(task.effort ?? "")} effort`}{task.context_pct != null && <ContextBadge pct={task.context_pct} />}{task.compacted && task.context_pct == null && <span className="sh-t2">Compacted · size shows after your next message</span>}{(task.status === "working" || task.status === "waiting") && <span>{duration(Date.now() - Date.parse(task.started))}</span>}</span>}
          {sel.kind === "session" && sessionProvider && <span className="sh-s sh-t3 ck-meta"><AgentIcon provider={sessionProvider} size={12} /> {providerName(sessionProvider)}{(row?.model ?? liveSession?.model) ? ` · ${modelName(row?.model ?? liveSession?.model ?? "")}` : ""}</span>}
          {task && !live && <button type="button" className="sh-btn sh-ghost" title="Closes this live chat window. The conversation is kept: find it under Earlier and continue it any time." onClick={() => run(taskDismiss(task.id).then(() => setSel({ kind: "new" })))}>Close chat</button>}
          {side}
          <button type="button" className={`sh-icon-btn ck-insp-toggle ${inspector ? "ck-insp-toggle-on" : ""}`} onClick={toggleInspector} aria-pressed={inspector} aria-label={side ? details : inspector ? "Hide inspector" : "Show inspector"} title={side ? details : inspector ? "Hide inspector" : "Show inspector"}>
            {side && !lead ? <ClockIcon size={16} /> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M15 4v16" /></svg>}
          </button>
        </header>

        {sel.kind === "new" && (
          <div className="ck-feed ck-new">
            <div className="ck-new-inner">
              <div className="ck-new-mark" aria-hidden="true"><Logo size={56} bare /></div>
              <h2 className="ck-new-title"><AgentIcon provider={local.name ? "local" : newAgent} size={17} /> What should {local.name ?? providerName(newAgent)} do?</h2>
              <p className="sh-t2">{local.name ? (newProject === NO_PROJECT ? "A chat on this computer. It can't read your files or run commands." : "Runs on this computer and works in the project's folder. Commands wait for your OK here.") : newAgent === "codex" ? "Codex works in the project's own folder, read-only. It asks here before it writes, uses the network or runs anything that needs more." : `${providerName(newAgent)} works in the project's own folder. Edits inside it happen on their own; commands and anything outside wait for your OK here.`}</p>
              <div className="ck-new-row">
                <div className="ck-new-project">
                  <label className="ck-new-field">
                    <span className="sh-cap">Project</span>
                    <SearchSelect className="sh-input" label="Project" value={newProject} onChange={setNewProject} options={projectOptions} />
                  </label>
                  {projects.length === 0 && <button type="button" className="sh-btn sh-pri" onClick={() => onAdd("add")}>Add a project</button>}
                </div>
                {runFields}
                <details className="ck-more">
                  <summary>More options{newIsolate || newLean ? ` (${Number(newIsolate) + Number(newLean && newAgent === "claude")} on)` : ""}</summary>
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
                      <span>Lean start (no MCP tools or skills)</span>
                    </label>
                    <InfoTip label="About the lean start">
                      Starts the chat without MCP tools (such as Canva or Adobe), skills and slash commands. The chat then begins with about half as much text to read (in one test 41K tokens down to 20K), and that is read again on every message, so each message costs less. Leave it off when you need those tools.
                    </InfoTip>
                  </div>
                )}
                </details>
              </div>
            </div>
          </div>
        )}
        {!openAgent && liveSession && (() => {
          const agents = liveSession.agents;
          return (agents.length > 0 || liveSession.background.length > 0) && <div className="ck-bg"><RunningCard agents={agents} total={liveSession.agents_total} commands={liveSession.background} onOpen={liveSession.provider === "claude" || liveSession.provider === "local" ? setOpenAgent : undefined} /></div>;
        })()}
        {task && !openAgent && <TaskThread t={task} onChange={onChange} onError={setError} onFix={task.status === "stopped" || task.status === "error" ? undefined : (text) => (task.status === "idle" ? taskSend(task.id, text, []) : taskQueue(task.id, text, [])).then(onChange).catch((e) => { setError(String(e)); throw e; })} />}
        {openAgent && (
          <div className="ck-agent-bar">
            <button type="button" className="sh-btn sh-ghost" onClick={() => setOpenAgent(null)}>← Back to the conversation</button>
            <span className="ck-agents-kind">{openAgent.kind}</span>
            <span className="ck-agents-what">{openAgent.description || "Sub-agent"}</span>
            <span className="sh-s sh-t3">{(liveSession?.agents.find((a) => a.id === openAgent.id) ?? openAgent).running ? "working now" : "finished"}</span>
          </div>
        )}
        {openAgent && liveSession && <SessionThread key={openAgent.id} id={liveSession.id} provider={liveSession.provider} running={(liveSession.agents.find((a) => a.id === openAgent.id) ?? openAgent).running} agent={openAgent.id} />}
        {sel.kind === "session" && sessionProvider && !openAgent && <SessionThread key={`${sel.id}:${sync}`} id={sel.id} provider={sessionProvider} running={runningElsewhere} />}
        {sel.kind === "session" && !sessionProvider && <div className="ck-feed"><p className="sh-s sh-t3 ck-center">Loading…</p></div>}
        {sel.kind === "task" && !task && <div className="ck-feed"><p className="sh-s sh-t3 ck-center">Opening the task…</p></div>}

        {error && <div className="ck-err" role="alert"><InfoIcon size={16} /><span>{error}</span><button type="button" className="sh-btn sh-ghost" onClick={() => setError("")}>Dismiss</button></div>}

        <div className="ck-compose-wrap">
          {studio.card(sel.kind === "new" ? runFields : chatRuns, sel.kind === "new" ? (local.name ? "local" : newAgent) : chatAgent ?? "claude", sel.kind === "new" && newAgent === "claude" && !local.name ? () => setNewModel("sonnet") : undefined)}
          {sel.kind === "new" && (
            <Composer key={`new-${project}`} choosing={studio.choosing} imageKey={`new:${draftKey ?? project}`} project={newProject} label="The task" placeholder={newProject ? `Ask ${local.name ?? providerName(newAgent)} in ${newProject} to …` : "Add a project first"} canSend={!!newProject} working={false} commands={commands} help={help} voice={voice} sendLabel="Start" autoFocus onError={setError}
              onSend={startNew} />
          )}
          {task && task.agent !== "claude" && task.context_pct != null && <ContextWarning used={task.context_tokens} pct={task.context_pct} busy={!(task.status === "idle" || ((task.status === "error" || task.status === "stopped") && !!task.session_id))} onCompact={() => (task.status === "idle" ? run(taskSend(task.id, "/compact", []).then(onChange)) : run(startTask(task.project, "/compact", task.session_id, [])))} />}
          {(chatAgent || !!heldTokens) && <SessionStrip busy={task?.status === "working"} model={chatAgent ? modelControl : null} note={modelNote} context={task?.context_pct ?? null} contextTokens={heldTokens} cacheUntil={task?.cache_until} permission={chatAgent ? permission : null}
            changed={<ChangedButton list={projectChanges.list} onReload={projectChanges.reload} onPanel={side ? undefined : () => { setShowChanges((n) => n + 1); if (!inspector) toggleInspector(); }} />}
            onHandoff={chatSession ? () => setBriefFor(briefFor === chatSession ? "" : chatSession) : undefined} onPlugins={chatAgent === "claude" ? () => setPluginsOpen(true) : undefined} />}
          {!!chatSession && briefFor === chatSession && createPortal(
            <div className="ob-scrim" role="dialog" aria-modal="true" aria-label="Handoff" onMouseDown={(e) => e.target === e.currentTarget && setBriefFor("")} onKeyDown={(e) => e.key === "Escape" && setBriefFor("")}>
              <div className="ob-panel sh-glass ck-handoff">
                <header className="pl-head">
                  <div className="pl-titles">
                    <h2 className="agent-label">Handoff</h2>
                    <p>Carry this chat on in a new one, with the same agent or another.</p>
                  </div>
                  <button type="button" className="vcard-x pl-x" onClick={() => setBriefFor("")} aria-label="Close" autoFocus><CloseIcon size={14} /></button>
                </header>
                <div className="ck-brief">
                  <HandoffPanel key={chatSession} id={chatSession} from={{ agent: chatAgent ?? row?.provider ?? "claude", model: chatModel, effort: task ? task.effort ?? "" : undefined }} onStart={(brief, run) => { setBriefFor(""); startFresh(task?.project ?? project, brief, run); }} />
                </div>
              </div>
            </div>,
            document.querySelector(".shell") ?? document.body,
          )}
          {task && (
            <Composer key={task.id} choosing={studio.choosing} imageKey={task.id} project={task.project} inChat={task.refs} label="Your next message" voice={voice} commands={commands} help={help} onError={setError}
              placeholder={task.status === "idle" ? "Reply, or give the next step" : task.status === "waiting" ? `${providerName(task.agent)} is waiting for your answer above` : live ? `${providerName(task.agent)} is working. ${task.agent === "claude" ? "Type your next message. Ctrl+Enter queues it." : "Ctrl+Enter queues a message for later."}` : task.session_id ? "Continue this conversation" : "This task can't be continued"}
              canSend={task.status === "idle" || ((task.status === "error" || task.status === "stopped") && !!task.session_id)}
              working={!!live}
              queued={task.queued}
              onQueue={(text, images, refs) => taskQueue(task.id, text, images, refs).then(onChange)}
              onSteer={task.status === "working" ? (text, images, refs) => taskSteer(task.id, text, images, refs).then(onChange) : undefined}
              onInterrupt={live ? () => run(taskInterrupt(task.id)) : undefined}
              onUnqueue={(i) => run(taskUnqueue(task.id, i))}
              onStop={() => run(taskStop(task.id))}
              onReadAloud={task.items.some((i) => i.kind === "agent") ? () => run(taskReadAloud(task.id)) : undefined}
              onSend={(text, images, refs) => (task.status === "idle" ? followUp(task, text, images, refs) : task.session_id ? continueChat(task.project, text, task.session_id, images, [...new Set([...task.refs, ...refs])], task.context_tokens) : startTask(task.project, text, null, images, null, false, undefined, undefined, refs))} />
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
          {sel.kind === "session" && runningElsewhere && liveSession && <p className="ck-readonly sh-s sh-t3">This conversation is running in {where(liveSession.entrypoint)} right now, so Jharoka shows it live and can't send to it. {sessionProvider === "claude" ? "You can continue it here once it finishes." : "Use its original app to reply."}</p>}
          {row && resumable && !runningElsewhere && liveSession && !liveSession.closed && liveSession.entrypoint.includes("vscode") && Date.now() - Date.parse(liveSession.last_active) < OPEN_ELSEWHERE_MS && <p className="ck-readonly sh-s sh-t3">This chat may still be open in VS Code. Continuing it here starts a second Claude on the same conversation and project.</p>}
          {row && !runningElsewhere && (resumable
            ? <Composer key={row.id} choosing={studio.choosing} imageKey={`row:${row.id}`} project={project} label="Continue this conversation" placeholder={`Continue this conversation with ${providerName(row.provider)}`} canSend working={false} commands={commands} help={help} voice={voice} sendLabel="Continue" onError={setError}
                onSend={(text, images, refs) => continueChat(project, text, row.id, images, refs)} />
            : <p className="ck-readonly sh-s sh-t3">{row.saved ? "Only a saved copy of this conversation is left, so it can't be continued." : `${providerName(row.provider)} conversations are read-only here. Use the original app to reply.`}</p>)}
        </div>
      </main>

      {inspector && (
        <>
          {!side && <div className="ck-resizer" role="separator" aria-orientation="vertical" aria-label="Resize the inspector" aria-valuenow={insp} aria-valuemin={MIN_INSPECTOR} aria-valuemax={maxInspector} tabIndex={0} onPointerDown={dragInspector} onKeyDown={nudgeInspector} onDoubleClick={() => setWide((w) => !w)} style={{ right: insp - 3 }} />}
          <Inspector projects={projectChanges.list} onReload={projectChanges.reload} showChanges={showChanges} chats={chats} project={project} task={task} row={row} whole={task?.agent === "claude" ? liveSession?.cost ?? history.find((s) => s.id === task.session_id)?.cost : undefined} wide={wide} picked={liveTask ? "" : modelPick} canSwitchNow={liveTask} onPickModel={pickModel} onWide={() => setWide((w) => !w)} onClose={toggleInspector} />
        </>
      )}
      {pluginsOpen && <PluginsModal onClose={() => setPluginsOpen(false)} />}
    </div>
  );
}
