import { useCallback, useEffect, useMemo, useState } from "react";
import { gigabytes, useMachine } from "./features/machine";
import { refreshUsage as refreshUsageNow, autoCheckEnabled, backgroundTasks, checkUpdate, claudePlugins, getSettings, hookStatus, takeNav, taskList, toggleWidget, useDashboard, voiceContext, workspaceProjects, projectGroups, type Groups, type AgentTask, type BackgroundTask, type HookStatus, type Nav, type PlanLimit, type Project, type UpdateInfo, type VoiceSettings } from "./api";
import { ChartIcon, CheckIcon, InboxIcon, ReportIcon, CompareIcon, PrIcon, ListIcon, FolderIcon, GraphIcon, HomeIcon, PulseIcon, RefreshIcon, SlidersIcon, SparkIcon, PlugIcon, PlusIcon, SpinIcon, TerminalIcon } from "./components/Icons";
import { SessionsView } from "./views/SessionsView";
import { ProjectsView } from "./views/ProjectsView";
import { GraphView } from "./views/GraphView";
import { SessionPage } from "./views/SessionPage";
import { GithubView } from "./views/GithubView";
import { BootScreen, PageSkeleton } from "./components/Skeleton";
import { LiveView } from "./views/LiveView";
import { InsightsView } from "./views/InsightsView";
import { HistoryView } from "./views/HistoryView";
import { SetupView } from "./views/SetupView";
import { SetupBar } from "./components/onboarding/SetupBar";
import { PluginsModal } from "./components/PluginsModal";
import { ModelCatalog } from "./components/cockpit/ModelSelect";
import { Wizard } from "./components/onboarding/Wizard";
import { useSetup } from "./components/onboarding/useSetup";
import { RecapView } from "./views/RecapView";
import { ReportView } from "./views/ReportView";
import { ReviewView } from "./views/ReviewView";
import { CompareView } from "./views/CompareView";
import { StartView } from "./views/StartView";
import { UpdatesCard } from "./components/UpdatesCard";
import { HomeView } from "./views/HomeView";
import { OrbitHome } from "./views/OrbitHome";
import { CockpitView, type CockpitTarget } from "./views/CockpitView";
import { NavDrawer } from "./components/NavDrawer";
import { AddProjectDialog } from "./components/AddProjectDialog";
import { buildGroups, useGroupPick } from "./features/groups";
import { claudeFiveHour, claudeWeek, projectInfos } from "./features/projects";
import { hotkeyLabel, useVoiceView, type VoiceInfo } from "./features/voice";

const PAGES = [
  { id: "home", group: "Watch", label: "Home", icon: <PulseIcon size={16} />, subtitle: "Your projects and agents, live" },
  { id: "cockpit", group: "Watch", label: "Cockpit", icon: <TerminalIcon size={16} />, subtitle: "Give Claude a task and watch it work" },
  { id: "overview", group: "Watch", label: "Overview", icon: <ChartIcon size={16} />, subtitle: "Your agents and activity at a glance" },
  { id: "live", group: "Watch", label: "Live", icon: <PulseIcon size={16} />, subtitle: "Every agent session and sub-agent, right now" },
  { id: "review", group: "Watch", label: "Review", icon: <InboxIcon size={16} />, subtitle: "Look at what finished, one session at a time" },
  { id: "sessions", group: "Watch", label: "Sessions", icon: <ListIcon size={16} />, subtitle: "Find, organize and hand off your conversations" },
  { id: "recap", group: "Watch", label: "Recap", icon: <CheckIcon size={16} />, subtitle: "What got done on a day, and how long it waited for you" },
  { id: "start", group: "Build", label: "New project", icon: <PlusIcon size={16} />, subtitle: "Describe an idea; your agent researches, proposes and sets up the repo" },
  { id: "compare", group: "Build", label: "Compare", icon: <CompareIcon size={16} />, subtitle: "Give one task to several agents and keep the best result" },
  { id: "projects", group: "Build", label: "Projects", icon: <FolderIcon size={16} />, subtitle: "Every agent's work, grouped by project" },
  { id: "graph", group: "Build", label: "Graph", icon: <GraphIcon size={16} />, subtitle: "Projects, sessions and sub-agents, connected" },
  { id: "insights", group: "Analyze", label: "Insights", icon: <SparkIcon size={16} />, subtitle: "What today is costing, and where it goes" },
  { id: "github", group: "Analyze", label: "GitHub", icon: <PrIcon size={16} />, subtitle: "Pull requests and issues, and how many your agents made" },
  { id: "report", group: "Analyze", label: "Report", icon: <ReportIcon size={16} />, subtitle: "Hours and spend per project, for a client or an expense report" },
  { id: "history", group: "Analyze", label: "History", icon: <ChartIcon size={16} />, subtitle: "Trends, projects and your working hours" },
  { id: "setup", group: "System", label: "Settings", icon: <SlidersIcon size={16} />, subtitle: "Agents, hooks, alerts and startup" },
  { id: "updates", group: "System", label: "Updates", icon: <RefreshIcon size={16} />, subtitle: "Your version of Jharoka and new releases" },
] as const;
const GROUPS = ["Watch", "Build", "Analyze", "System"] as const;
type PageId = (typeof PAGES)[number]["id"];

function usageTitle(l: PlanLimit) {
  const resets = l.resets_at ? `, resets ${new Date(l.resets_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "";
  return `Claude ${l.window}${l.estimate ? ", estimate" : ""}${resets}`;
}

function Meter({ label, value, tone, estimate, title }: { label: string; value: number | null; tone?: "claude"; estimate?: boolean; title?: string }) {
  const level = value == null ? "" : value >= 90 ? "sh-meter-high" : value >= 75 ? "sh-meter-warn" : "";
  return (
    <span className="sh-meter-row" title={title}>
      {label}
      <span className={`sh-meter ${tone ? `sh-meter-${tone}` : ""} ${level}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}><i style={{ width: `${value ?? 0}%` }} /></span>
      <b className={level.replace("sh-meter-", "sh-lvl-")}>{value == null ? "…" : `${estimate ? "~" : ""}${value}%`}</b>
    </span>
  );
}

export default function Dashboard() {
  const [page, setPage] = useState<PageId>("home");
  const [fast, setFast] = useState(false);
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [setupTab, setSetupTab] = useState<"general" | "voice" | "agents">("general");
  const [openSessionId, setOpenSessionId] = useState<string | null>(null);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [cockpit, setCockpit] = useState<CockpitTarget>({ project: "", task: null, session: null, seq: 0 });
  const [crumb, setCrumb] = useState("");
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState<"add" | "clone" | "roots" | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings | null>(null);
  const voiceView = useVoiceView();
  const voice: VoiceInfo = useMemo(() => ({ view: voiceView, settings: voiceSettings }), [voiceView, voiceSettings]);
  const { data, error, reload } = useDashboard(fast ? 1500 : 4000);
  useEffect(() => setFast(!!data && (data.approvals.length > 0 || data.replies.some((r) => r.status === "running"))), [data]);
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [agentTasks, setAgentTasks] = useState<AgentTask[]>([]);
  const [nav, setNav] = useState<Nav | null>(null);

  const openCockpit = useCallback((name: string, target: { task?: string | null; session?: string | null } = {}) => {
    setOpenSessionId(null);
    setMenu(false);
    setCockpit((c) => ({ project: name, task: target.task ?? null, session: target.session ?? null, seq: c.seq + 1 }));
    setPage("cockpit");
  }, []);

  const [groupMap, setGroupMap] = useState<Groups>({ labels: {}, moves: {} });
  const [group, setGroup] = useGroupPick();
  const loadProjects = useCallback(() => { workspaceProjects().then(setProjects).catch(() => {}); projectGroups().then(setGroupMap).catch(() => {}); }, []);
  useEffect(() => { window.addEventListener("agentpulse-groups", loadProjects); return () => window.removeEventListener("agentpulse-groups", loadProjects); }, [loadProjects]);
  useEffect(() => {
    loadProjects();
    const t = setInterval(loadProjects, 20000);
    return () => clearInterval(t);
  }, [loadProjects]);

  const loadAgentTasks = useCallback(() => {
    taskList().then(setAgentTasks).catch(() => {});
    takeNav().then((n) => {
      if (!n) return;
      setNav(n);
      setOpenSessionId(null);
      setMenu(false);
      if (n.page === "compare") setPage("compare");
      else openCockpit(n.project, { task: n.task || null, session: n.session || null });
    }).catch(() => {});
  }, [openCockpit]);
  useEffect(() => {
    const tick = () => backgroundTasks().then((t) => setTasks(t ?? [])).catch(() => {});
    tick();
    const t = setInterval(tick, 1500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    loadAgentTasks();
    const t = setInterval(loadAgentTasks, 1000);
    return () => clearInterval(t);
  }, [loadAgentTasks]);
  useEffect(() => { getSettings().then((s) => setVoiceSettings(s.voice)).catch(() => {}); }, [page]);

  const [hooks, setHooks] = useState<HookStatus | null>(null);
  const recheck = useCallback(() => { hookStatus().then(setHooks).catch(() => {}); }, []);
  useEffect(recheck, [recheck]);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  useEffect(() => { if (autoCheckEnabled()) checkUpdate().then(setUpdate).catch(() => {}); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMenu((m) => !m);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setup = useSetup(hooks, data?.sources ?? []);
  const [wizard, setWizard] = useState<number | null>(null);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [pluginCount, setPluginCount] = useState<number | null>(null);
  useEffect(() => { claudePlugins().then((p) => setPluginCount(p.filter((x) => x.enabled).length)).catch(() => {}); }, [pluginsOpen]);
  useEffect(() => {
    if (!setup.ready || setup.onboarded) return;
    if (setup.required.length > 0) setWizard((w) => w ?? 0);
    else setup.finish();
  }, [setup.ready, setup.onboarded, setup.required.length]);
  const sessions = data?.sessions ?? [];
  const seenModels = useMemo(() => [...sessions].sort((a, b) => b.last_active.localeCompare(a.last_active)).map((s) => s.model).filter(Boolean), [sessions]);
  const infos = useMemo(() => projectInfos(projects, agentTasks, sessions), [projects, agentTasks, sessions]);
  const groups = useMemo(() => buildGroups(infos, groupMap), [infos, groupMap]);
  const groupPick = groups.some((x) => x.key === group) ? group : "";
  const voiceProject = (page === "cockpit" ? cockpit.project : "") || [...agentTasks].reverse().find((x) => x.status === "idle")?.project || infos[0]?.name || null;
  const ownsMic = (page === "home" || page === "cockpit") && !openSessionId;
  useEffect(() => {
    voiceContext(voiceProject, ownsMic).catch(() => {});
  }, [voiceProject, ownsMic]);
  const taskPending = agentTasks.reduce((n, t) => n + t.pending.length, 0);
  const needs = (data ? Math.max(data.needs_you, data.approvals.length) : 0) + taskPending;
  const working = (data?.working ?? 0) + agentTasks.filter((t) => t.status === "working" && !sessions.some((s) => s.id === t.session_id && s.state === "working")).length;
  const setupNeeded = !!hooks && hooks.missing.length > 0;
  const machine = useMachine();
  const five = data ? claudeFiveHour(data.limits) : null;
  const week = data ? claudeWeek(data.limits) : null;
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const refreshUsage = () => {
    setRefreshing(true);
    setRefreshError("");
    refreshUsageNow().then(reload).catch((e) => setRefreshError(String(e))).finally(() => setRefreshing(false));
  };

  const navigate = (target: string) => {
    setMenu(false);
    setProject("");
    setQuery("");
    setOpenProject(null);
    setOpenSessionId(null);
    if (target === "setup") setSetupTab("general");
    if (target === "cockpit") { openCockpit(cockpit.project || infos[0]?.name || ""); return; }
    setPage(target as PageId);
  };

  const current = PAGES.find((p) => p.id === page)!;
  const cockpitProject = cockpit.project || infos[0]?.name || "";
  const crumbs: { label: string; onClick?: () => void }[] = [];
  if (page === "cockpit") {
    crumbs.push({ label: cockpitProject || "Cockpit", onClick: crumb ? () => openCockpit(cockpitProject) : undefined });
    if (crumb) crumbs.push({ label: crumb });
  } else crumbs.push({ label: openSessionId ? "Session" : current.label });

  const phase = voice.view?.phase ?? "idle";
  const micChip = !voiceSettings?.enabled
    ? { cls: "", text: "Voice off", title: "Turn on voice input in Settings" }
    : phase === "listening"
      ? { cls: "sh-chip-live", text: "Listening", title: "The microphone is on" }
      : phase === "working"
        ? { cls: "sh-chip-busy", text: "Understanding", title: "Turning your words into a command" }
        : { cls: "", text: `${voiceSettings.mode === "toggle" ? "Press" : "Hold"} ${hotkeyLabel(voiceSettings.hotkey)}`, title: "Talk to Jharoka from anywhere in Windows" };

  const fullBleed = !openSessionId && (page === "home" || page === "cockpit");

  return (
    <ModelCatalog.Provider value={seenModels}>
    <div className="shell">
      <header className="sh-bar">
        <button type="button" className="sh-menu" onClick={() => setMenu(true)} aria-label={`Menu${needs ? `, ${needs} need you` : ""}`} aria-haspopup="dialog" aria-expanded={menu} title="Menu (Ctrl+K)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          {(needs > 0 || setupNeeded || !!update?.available) && <span className={`sh-menu-badge ${needs > 0 ? "sh-need-bg" : ""}`}>{needs > 0 ? needs : ""}</span>}
        </button>
        {(page !== "home" || openSessionId) && (
          <button type="button" className="sh-menu" onClick={() => navigate("home")} aria-label="Home" title="Home">
            <HomeIcon size={16} />
          </button>
        )}
        <nav className="sh-crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i} className="sh-crumb">
              {i > 0 && <span className="sh-sep" aria-hidden="true">/</span>}
              {c.onClick ? <button type="button" onClick={c.onClick}>{c.label}</button> : <span aria-current={i === crumbs.length - 1 ? "page" : undefined} className={i === crumbs.length - 1 ? "sh-crumb-on" : ""}>{c.label}</span>}
            </span>
          ))}
        </nav>
        <div className="sh-grow" />
        {tasks.length > 0 && (
          <span className="sh-bg-task sh-s" role="status" title="Jharoka is working in the background">
            <SpinIcon size={12} />
            <span>{tasks[0].label}{tasks[0].total > 0 ? ` ${tasks[0].done}/${tasks[0].total}` : "…"}{tasks.length > 1 ? ` +${tasks.length - 1}` : ""}</span>
          </span>
        )}
        <div className="sh-status" role="status" aria-live="polite">
          {working > 0 && <span className="sh-stat"><span className="sh-dot sh-work" aria-hidden="true" />{working} working</span>}
          {needs > 0 && <button type="button" className="sh-stat sh-stat-need" onClick={() => navigate("home")}><span className="sh-dot sh-need" aria-hidden="true" />{needs} need{needs === 1 ? "s" : ""} you</button>}
          {data && working === 0 && needs === 0 && <span className="sh-stat sh-t3">All quiet</span>}
          {machine && <span className="sh-stat sh-hide-s" title={`This computer: ${machine.cpu_percent ?? "measuring"}% of the processor, ${gigabytes(machine.memory_used_mb)} of ${gigabytes(machine.memory_total_mb)} memory`}><Meter label="CPU" value={machine.cpu_percent} /><Meter label="RAM" value={machine.memory_percent} /></span>}
          {five && (
            <span className="sh-stat sh-hide-s">
              <Meter label="Claude 5h" value={Math.round(five.used_percent)} tone="claude" estimate={five.estimate} title={usageTitle(five)} />
              {week && <Meter label="Week" value={Math.round(week.used_percent)} tone="claude" estimate={week.estimate} title={usageTitle(week)} />}
              <button type="button" className="sh-refresh" onClick={refreshUsage} disabled={refreshing} aria-label="Refresh Claude usage now" title={refreshError || "Ask Claude Code for the real usage now"}>
                {refreshing ? <SpinIcon size={13} /> : <RefreshIcon size={13} />}
              </button>
            </span>
          )}
        </div>
        <span className="sh-vrule" aria-hidden="true" />
        {pluginCount !== null && pluginCount > 0 && (
          <button type="button" className="sh-chip" title="The Claude Code plugins that are turned on" onClick={() => setPluginsOpen(true)} aria-label={`${pluginCount} Claude Code plugins`}>
            <PlugIcon size={13} />
            <span className="sh-hide-s">{pluginCount} plugin{pluginCount === 1 ? "" : "s"}</span>
          </button>
        )}
        <button type="button" className={`sh-chip ${micChip.cls}`} title={micChip.title} onClick={() => { if (!voiceSettings?.enabled) { setSetupTab("voice"); navigate("setup"); } }} aria-label={`Voice: ${micChip.text}`}>
          <span className="sh-dot sh-mic-dot" aria-hidden="true" />
          <span className="sh-hide-s">{micChip.text}</span>
        </button>
      </header>
      <div className="sh-slot"><SetupBar setup={setup} onOpen={setWizard} /></div>

      {fullBleed && !data && !error && <BootScreen />}
      {fullBleed && (!!data || !!error) && page === "home" && (
        <OrbitHome
          data={data}
          tasks={agentTasks}
          projects={infos}
          groups={groups}
          group={groupPick}
          onGroup={setGroup}
          voice={voice}
          onProject={(name) => openCockpit(name)}
          onTask={(t) => openCockpit(t.project, { task: t.id })}
          onChat={(project, session) => openCockpit(project, { session })}
          onAdd={() => setAdding("add")}
          onChange={loadAgentTasks}
        />
      )}
      {fullBleed && (!!data || !!error) && page === "cockpit" && (
        <CockpitView
          target={cockpit}
          data={data}
          tasks={agentTasks}
          projects={infos}
          rawProjects={projects}
          groups={groups}
          group={groupPick}
          onGroup={setGroup}
          voice={voice}
          onProject={(name) => openCockpit(name)}
          onAdd={(mode) => setAdding(mode)}
          onChange={loadAgentTasks}
          onProjectsChange={loadProjects}
          onTitle={setCrumb}
        />
      )}
      {!fullBleed && (
        <main className="content sh-page">
          <header className="page-head">
            <div>
              <h1>{openSessionId ? "Session" : current.label}</h1>
              {!openSessionId && <p className="muted">{current.subtitle}</p>}
            </div>
          </header>
          {error && <p className="callout callout-error" role="alert">Couldn't read usage: {error}</p>}
          {openSessionId ? (
            <SessionPage id={openSessionId} data={data} onBack={() => setOpenSessionId(null)} />
          ) : page === "setup" ? (
            <SetupView onGuide={() => setWizard(0)} initialTab={setupTab} status={hooks} setStatus={setHooks} recheck={recheck} sources={data?.sources ?? []} />
          ) : page === "updates" ? (
            <UpdatesCard initial={update} />
          ) : page === "sessions" ? (
            <SessionsView initialProject={project} initialQuery={query} onOpen={setOpenSessionId} />
          ) : page === "graph" ? (
            <GraphView data={data} onProject={(name) => { setOpenProject(name); setPage("projects"); }} onSession={setOpenSessionId} />
          ) : page === "start" ? (
            <StartView />
          ) : page === "github" ? (
            <GithubView />
          ) : page === "compare" ? (
            <CompareView prefill={nav} />
          ) : page === "recap" ? (
            <RecapView />
          ) : page === "report" ? (
            <ReportView />
          ) : page === "projects" ? (
            <ProjectsView data={data} selected={openProject} onSelect={setOpenProject} onOpenSession={setOpenSessionId} />
          ) : !data ? (
            <PageSkeleton />
          ) : page === "review" ? (
            <ReviewView data={data} onReload={reload} />
          ) : page === "overview" ? (
            <HomeView data={data} onNavigate={navigate} onOpenSession={setOpenSessionId} />
          ) : page === "live" ? (
            <LiveView data={data} hooksMissing={!!hooks && hooks.missing.some((m) => m !== "StatusLine")} statusLineOn={!!hooks && !hooks.missing.includes("StatusLine")} onSettings={() => { setSetupTab("agents"); setPage("setup"); }} onRefresh={reload} onOpenSession={setOpenSessionId} />
          ) : page === "insights" ? (
            <InsightsView data={data} onOpenGithub={() => navigate("github")} />
          ) : (
            <HistoryView data={data} onOpenGithub={() => navigate("github")} />
          )}
        </main>
      )}

      <NavDrawer
        open={menu}
        onClose={() => setMenu(false)}
        pages={PAGES}
        groups={GROUPS}
        current={openSessionId ? "" : page}
        badges={{ home: needs || undefined, live: data ? Math.max(data.needs_you, data.approvals.length) || undefined : undefined, cockpit: taskPending || undefined, setup: setupNeeded ? "dot" : undefined, updates: update?.available ? "dot" : undefined }}
        projects={infos}
        onPage={navigate}
        onProject={(name) => openCockpit(name)}
        onWidget={() => toggleWidget()}
      />
      {adding && (
        <AddProjectDialog
          focus={adding}
          onClose={() => { setAdding(null); loadProjects(); }}
          onAdded={(name) => { setAdding(null); setGroup(""); loadProjects(); if (name) openCockpit(name); }}
        />
      )}
      {pluginsOpen && <PluginsModal onClose={() => setPluginsOpen(false)} onSettings={() => { navigate("setup"); setSetupTab("agents"); }} />}
      {wizard !== null && setup.ready && (
        <Wizard setup={setup} hooks={hooks} setHooks={setHooks} start={wizard} onClose={() => { setup.finish(); setWizard(null); setup.refresh(); }} onSettings={(tab) => { navigate("setup"); setSetupTab(tab === "notifications" ? "general" : tab); }} />
      )}
    </div>
    </ModelCatalog.Provider>
  );
}
