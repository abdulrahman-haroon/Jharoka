import { useCallback, useEffect, useMemo, useState } from "react";
import { gigabytes, useMachine } from "./features/machine";
import { GROUPS, PAGES, type PageId } from "./features/pages";
import { useShortcuts } from "./features/useShortcuts";
import { claudeCatalog, claudeModels, type ClaudeModelInfo, refreshUsage as refreshUsageNow, autoCheckEnabled, backgroundTasks, appVersion, checkUpdate, claudePlugins, getSettings, hookStatus, takeNav, taskList, toggleWidget, useDashboard, voiceContext, workspaceProjects, projectGroups, type Groups, type AgentTask, type BackgroundTask, type HookStatus, type Nav, type PlanLimit, type Project, type UpdateInfo, type VoiceSettings } from "./api";
import { RefreshIcon, PlugIcon, SpinIcon } from "./components/Icons";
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
import { ModelCatalog, ClaudeCatalog } from "./components/cockpit/ModelSelect";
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
import { WorklistHome } from "./views/WorklistHome";
import { CockpitView, type CockpitTarget } from "./views/CockpitView";
import { NavDrawer } from "./components/NavDrawer";
import { Sidebar } from "./components/Sidebar";
import { HomeSwitch, useHomeView } from "./components/HomeSwitch";
import { AddProjectDialog } from "./components/AddProjectDialog";
import { buildGroups, useGroupPick } from "./features/groups";
import { claudeFiveHour, claudeWeek, projectInfos } from "./features/projects";
import { hotkeyLabel, useVoiceView, type VoiceInfo } from "./features/voice";
import { money } from "./format";

function usageTitle(l: PlanLimit) {
  const resets = l.resets_at ? `, resets ${new Date(l.resets_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "";
  return `Claude ${l.window}${l.estimate ? ", estimate" : ""}${resets}`;
}

function Meter({ label, value, estimate, title }: { label: string; value: number | null; estimate?: boolean; title?: string }) {
  const level = value == null ? "" : value >= 90 ? "sh-meter-high" : value >= 75 ? "sh-meter-warn" : "";
  return (
    <span className="sh-meter-row" title={title}>
      {label}
      <span className={`sh-meter ${level}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}><i style={{ width: `${value ?? 0}%` }} /></span>
      <b className={level.replace("sh-meter-", "sh-lvl-")}>{value == null ? "…" : `${estimate ? "~" : ""}${value}%`}</b>
    </span>
  );
}

export default function Dashboard() {
  const [page, setPage] = useState<PageId>("home");
  const [homeView, setHomeView] = useHomeView();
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
  const [target, setTarget] = useState<Nav | null>(null);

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
      setTarget(n);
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
  const [version, setVersion] = useState("");
  useEffect(() => { appVersion().then(setVersion).catch(() => {}); }, []);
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
  // Ids Claude Code itself resolves its aliases to (checked in the background), then what your sessions used.
  const [liveModels, setLiveModels] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<ClaudeModelInfo[]>([]);
  useEffect(() => {
    let stop = false;
    const ask = () => Promise.all([claudeModels(), claudeCatalog()]).then(([m, c]) => { if (stop) return; setLiveModels(m); setCatalog(c); if (!c.length) setTimeout(ask, 20000); }).catch(() => {});
    ask();
    return () => { stop = true; };
  }, []);
  const seenModels = useMemo(() => [...liveModels, ...[...sessions].sort((a, b) => b.last_active.localeCompare(a.last_active)).map((s) => s.model).filter(Boolean)], [sessions, liveModels]);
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
  const shortcuts = useShortcuts();
  const five = data ? claudeFiveHour(data.limits) : null;
  const week = data ? claudeWeek(data.limits) : null;
  const copilot = data?.limits.find((l) => l.provider === "copilot");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const refreshUsage = () => {
    setRefreshing(true);
    setRefreshError("");
    refreshUsageNow().then(reload).catch((e) => setRefreshError(String(e))).finally(() => setRefreshing(false));
  };

  const navigate = (id: string) => {
    setMenu(false);
    setProject("");
    setQuery("");
    setOpenProject(null);
    setOpenSessionId(null);
    if (id === "setup") setSetupTab("general");
    if (id === "cockpit") { openCockpit(cockpit.project || infos[0]?.name || ""); return; }
    setPage(id as PageId);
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
  const onHome = fullBleed && page === "home";
  const nav = {
    pages: PAGES,
    groups: GROUPS,
    current: openSessionId ? "" : page,
    projects: infos,
    onPage: navigate,
    onProject: (name: string) => openCockpit(name),
    onWidget: () => toggleWidget(),
  };
  const live = data ? Math.max(data.needs_you, data.approvals.length) || undefined : undefined;
  const badges = { live, review: data?.unchecked.length || undefined, cockpit: taskPending || undefined, setup: setupNeeded ? "dot" as const : undefined, updates: update?.available ? "dot" as const : undefined };
  const refreshAll = () => { reload(); loadAgentTasks(); };

  return (
    <ModelCatalog.Provider value={seenModels}><ClaudeCatalog.Provider value={catalog}>
    <div className="shell">
      <Sidebar {...nav} badges={badges} version={version} onSearch={() => setMenu(true)} onAdd={() => setAdding("add")} />
      <header className="sh-bar">
        <button type="button" className="sh-menu sh-narrow" onClick={() => setMenu(true)} aria-label={`Menu${needs ? `, ${needs} need you` : ""}`} aria-haspopup="dialog" aria-expanded={menu} title="Menu (Ctrl+K)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          {(needs > 0 || setupNeeded || !!update?.available) && <span className={`sh-menu-badge ${needs > 0 ? "sh-need-bg" : ""}`}>{needs > 0 ? needs : ""}</span>}
        </button>
        {onHome ? <HomeSwitch view={homeView} onView={setHomeView} /> : (
          <nav className="sh-crumbs" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              <span key={i} className="sh-crumb">
                {i > 0 && <span className="sh-sep" aria-hidden="true">/</span>}
                {c.onClick ? <button type="button" onClick={c.onClick}>{c.label}</button> : <span aria-current={i === crumbs.length - 1 ? "page" : undefined} className={i === crumbs.length - 1 ? "sh-crumb-on" : ""}>{c.label}</span>}
              </span>
            ))}
          </nav>
        )}
        <div className="sh-grow" />
        {tasks.length > 0 && (
          <span className="sh-bg-task sh-s" role="status" title="Jharoka is working in the background">
            <SpinIcon size={12} />
            <span>{tasks[0].label}{tasks[0].total > 0 ? ` ${tasks[0].done}/${tasks[0].total}` : "…"}{tasks.length > 1 ? ` +${tasks.length - 1}` : ""}</span>
          </span>
        )}
        <div className="sh-status" role="status" aria-live="polite">
          {!onHome && (
            <>
              {working > 0 && <span className="sh-stat"><span className="sh-dot sh-work" aria-hidden="true" />{working} working</span>}
              {needs > 0 && <button type="button" className="sh-stat sh-stat-need" onClick={() => navigate("home")}><span className="sh-dot sh-need" aria-hidden="true" />{needs} need{needs === 1 ? "s" : ""} you</button>}
              {data && working === 0 && needs === 0 && <span className="sh-stat sh-t3">All quiet</span>}
            </>
          )}
          {machine && <span className="sh-stat sh-wide" title={`This computer: ${machine.cpu_percent ?? "measuring"}% of the processor, ${gigabytes(machine.memory_used_mb)} of ${gigabytes(machine.memory_total_mb)} memory`}><span>CPU {machine.cpu_percent ?? "…"}%</span><span>RAM {machine.memory_percent}%</span></span>}
          {five && (
            <span className="sh-stat sh-hide-s">
              <Meter label="Claude 5h" value={Math.round(five.used_percent)} estimate={five.estimate} title={usageTitle(five)} />
              {week && <Meter label="Week" value={Math.round(week.used_percent)} estimate={week.estimate} title={usageTitle(week)} />}
              <button type="button" className="sh-refresh" onClick={refreshUsage} disabled={refreshing} aria-label="Refresh Claude usage now" title={refreshError || "Ask Claude Code for the real usage now"}>
                {refreshing ? <SpinIcon size={13} /> : <RefreshIcon size={13} />}
              </button>
            </span>
          )}
          {copilot && <span className="sh-stat sh-wide"><Meter label="Copilot" value={Math.round(copilot.used_percent)} estimate={copilot.estimate} title={copilot.detail ?? undefined} /></span>}
          {data && <span className="sh-stat" title="At API prices"><span><b>{money(data.today_cost)}</b> today</span></span>}
        </div>
        <span className="sh-vrule" aria-hidden="true" />
        {pluginCount !== null && pluginCount > 0 && (
          <button type="button" className="sh-chip sh-wide" title="The Claude Code plugins that are turned on" onClick={() => setPluginsOpen(true)} aria-label={`${pluginCount} Claude Code plugins`}>
            <PlugIcon size={13} />
            <span>{pluginCount} plugin{pluginCount === 1 ? "" : "s"}</span>
          </button>
        )}
        <button type="button" className={`sh-chip ${micChip.cls}`} title={micChip.title} onClick={() => { if (!voiceSettings?.enabled) { setSetupTab("voice"); navigate("setup"); } }} aria-label={`Voice: ${micChip.text}`}>
          <span className="sh-dot sh-mic-dot" aria-hidden="true" />
          <span className="sh-wide">{micChip.text}</span>
        </button>
      </header>
      <div className="sh-slot"><SetupBar setup={setup} onOpen={setWizard} /></div>

      {fullBleed && !data && !error && <BootScreen />}
      {onHome && (!!data || !!error) && homeView === "worklist" && (
        <WorklistHome
          data={data}
          tasks={agentTasks}
          projects={infos}
          voice={voice}
          onTask={(t) => openCockpit(t.project, { task: t.id })}
          onChat={(project, session) => openCockpit(project, { session })}
          onProject={(name) => openCockpit(name)}
          onAdd={() => setAdding("add")}
          onAllSessions={() => navigate("sessions")}
          onChange={refreshAll}
        />
      )}
      {onHome && (!!data || !!error) && homeView === "orbit" && (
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
          shortcuts={shortcuts.list.flatMap((id) => PAGES.filter((p) => p.id === id))}
          onGo={(id) => navigate(id as PageId)}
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
          onRefresh={() => { reload(); loadAgentTasks(); loadProjects(); }}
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
            <CompareView prefill={target} />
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

      <NavDrawer {...nav} open={menu} onClose={() => setMenu(false)} badges={{ ...badges, home: needs || undefined }} />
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
    </ClaudeCatalog.Provider></ModelCatalog.Provider>
  );
}
