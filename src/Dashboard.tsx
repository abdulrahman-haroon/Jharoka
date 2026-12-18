import { useCallback, useEffect, useState } from "react";
import { autoCheckEnabled, backgroundTasks, checkUpdate, hookStatus, takeNav, taskList, toggleWidget, useDashboard, type AgentTask, type BackgroundTask, type HookStatus, type Nav, type UpdateInfo } from "./api";
import { ChartIcon, CheckIcon, InboxIcon, ReportIcon, CompareIcon, PrIcon, ListIcon, FolderIcon, GraphIcon, PinIcon, PulseIcon, RefreshIcon, SlidersIcon, SparkIcon, PlusIcon, SpinIcon, TerminalIcon } from "./components/Icons";
import { Logo } from "./components/Logo";
import { SessionsView } from "./views/SessionsView";
import { ProjectsView } from "./views/ProjectsView";
import { GraphView } from "./views/GraphView";
import { SessionPage } from "./views/SessionPage";
import { GithubView } from "./views/GithubView";
import { PageSkeleton } from "./components/Skeleton";
import { LiveView } from "./views/LiveView";
import { InsightsView } from "./views/InsightsView";
import { HistoryView } from "./views/HistoryView";
import { SetupView } from "./views/SetupView";
import { RecapView } from "./views/RecapView";
import { ReportView } from "./views/ReportView";
import { ReviewView } from "./views/ReviewView";
import { CompareView } from "./views/CompareView";
import { StartView } from "./views/StartView";
import { WorkspaceView } from "./views/WorkspaceView";
import { UpdatesCard } from "./components/UpdatesCard";
import { HomeView } from "./views/HomeView";

const PAGES = [
  { id: "home", group: "Watch", label: "Home", icon: <ChartIcon />, subtitle: "Your agents and activity at a glance" },
  { id: "live", group: "Watch", label: "Live", icon: <PulseIcon />, subtitle: "Every agent session and sub-agent, right now" },
  { id: "review", group: "Watch", label: "Review", icon: <InboxIcon />, subtitle: "Look at what finished, one session at a time" },
  { id: "sessions", group: "Watch", label: "Sessions", icon: <ListIcon />, subtitle: "Find, organize and hand off your conversations" },
  { id: "recap", group: "Watch", label: "Recap", icon: <CheckIcon size={18} />, subtitle: "What got done on a day, and how long it waited for you" },
  { id: "work", group: "Build", label: "Workspace", icon: <TerminalIcon size={18} />, subtitle: "Give Claude a task and watch it work, without opening a terminal" },
  { id: "start", group: "Build", label: "New project", icon: <PlusIcon />, subtitle: "Describe an idea; your agent researches, proposes and sets up the repo" },
  { id: "compare", group: "Build", label: "Compare", icon: <CompareIcon />, subtitle: "Give one task to several agents and keep the best result" },
  { id: "projects", group: "Build", label: "Projects", icon: <FolderIcon />, subtitle: "Every agent's work, grouped by project" },
  { id: "graph", group: "Build", label: "Graph", icon: <GraphIcon />, subtitle: "Projects, sessions and sub-agents, connected" },
  { id: "insights", group: "Analyze", label: "Insights", icon: <SparkIcon />, subtitle: "What today is costing, and where it goes" },
  { id: "github", group: "Analyze", label: "GitHub", icon: <PrIcon />, subtitle: "Pull requests and issues, and how many your agents made" },
  { id: "report", group: "Analyze", label: "Report", icon: <ReportIcon />, subtitle: "Hours and spend per project, for a client or an expense report" },
  { id: "history", group: "Analyze", label: "History", icon: <ChartIcon />, subtitle: "Trends, projects and your working hours" },
  { id: "setup", group: "System", label: "Settings", icon: <SlidersIcon />, subtitle: "Agents, hooks, alerts and startup" },
  { id: "updates", group: "System", label: "Updates", icon: <RefreshIcon />, subtitle: "Your version of Jharoka and new releases" },
] as const;
const MAIN_GROUPS = ["Watch", "Build", "Analyze"] as const;
type PageId = (typeof PAGES)[number]["id"];

export default function Dashboard() {
  const [page, setPage] = useState<PageId>("home");
  const [fast, setFast] = useState(false);
  // The project picked on the Projects page, preselected on Sessions.
  const [project, setProject] = useState("");
  // A session picked on the Graph page, prefilled in the Sessions search.
  const [query, setQuery] = useState("");
  const [setupTab, setSetupTab] = useState<"general" | "agents">("general");
  const [openSessionId, setOpenSessionId] = useState<string | null>(null);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const { data, error, reload } = useDashboard(fast ? 1500 : 4000);
  // Poll faster while an approval counts down or a quick reply is streaming in.
  useEffect(() => setFast(!!data && (data.approvals.length > 0 || data.replies.some((r) => r.status === "running"))), [data]);
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [agentTasks, setAgentTasks] = useState<AgentTask[]>([]);
  const [nav, setNav] = useState<Nav | null>(null);
  const loadAgentTasks = useCallback(() => {
    taskList().then(setAgentTasks).catch(() => {});
    takeNav().then((n) => {
      if (!n) return;
      setNav(n);
      setOpenSessionId(null);
      setOpenProject(null);
      setPage(n.page === "compare" ? "compare" : "work");
    }).catch(() => {});
  }, []);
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
  const taskWaiting = agentTasks.filter((t) => t.status === "waiting").length;
  const [hooks, setHooks] = useState<HookStatus | null>(null);
  const recheck = useCallback(() => { hookStatus().then(setHooks).catch(() => {}); }, []);
  useEffect(recheck, [recheck]);
  // A new approval request jumps to the Live page, where the card is.
  const approvalCount = data?.approvals.length ?? 0;
  useEffect(() => { if (approvalCount > 0) { setOpenSessionId(null); setPage("live"); } }, [approvalCount]);
  // One quiet update check per launch (opt-out in Settings). Failures stay silent here.
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  useEffect(() => { if (autoCheckEnabled()) checkUpdate().then(setUpdate).catch(() => {}); }, []);

  const setupNeeded = !!hooks && hooks.missing.length > 0;
  const current = PAGES.find((p) => p.id === page)!;
  const needs = data ? Math.max(data.needs_you, data.approvals.length) : 0;
  const status = !data ? "" : [
    needs && `${needs} need${needs === 1 ? "s" : ""} you`,
    data.working && `${data.working} working`,
    data.agents_running && `${data.agents_running} sub‑agent${data.agents_running === 1 ? "" : "s"}`, // non-breaking hyphen
  ].filter(Boolean).join(" · ") || "All quiet";
  const navigate = (target: PageId) => {
    setProject("");
    setQuery("");
    setOpenProject(null);
    setOpenSessionId(null);
    setPage(target);
  };

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Sections">
        <div className="brand">
          <Logo size={34} />
          <span className="brand-text">
            <span className="brand-name">Jharoka</span>
            <span className="brand-sub">for AI coding agents</span>
          </span>
        </div>
        {MAIN_GROUPS.map((group) => (
          <div className="nav-group" key={group} role="group" aria-label={group}>
            <span className="nav-heading">{group}</span>
            {PAGES.filter((p) => p.group === group).map((p) => (
              <button
                key={p.id}
                className={`nav ${page === p.id ? "nav-on" : ""}`}
                aria-current={page === p.id ? "page" : undefined}
                onClick={() => navigate(p.id)}
              >
                {p.icon}
                <span className="nav-label">{p.label}</span>
                {p.id === "live" && needs > 0 && <span className="nav-count">{needs}</span>}
                {p.id === "work" && taskWaiting > 0 && <span className="nav-count">{taskWaiting}</span>}
              </button>
            ))}
          </div>
        ))}
        <div className="sidebar-foot">
          {tasks.length > 0 && (
            <div className="side-task" role="status" aria-live="polite" title="Jharoka is working in the background">
              <SpinIcon size={13} />
              <span>{tasks[0].label}{tasks[0].total > 0 ? ` ${tasks[0].done}/${tasks[0].total}` : "…"}{tasks.length > 1 ? ` +${tasks.length - 1}` : ""}</span>
            </div>
          )}
          {data && (
            <div className={`side-status ${needs ? "side-needs" : data.working + data.agents_running ? "side-busy" : ""}`} role="status">
              <span className={`dot ${needs ? "dot-needs_you" : data.working + data.agents_running ? "dot-working" : ""}`} />
              <span>{status}</span>
            </div>
          )}
          <div className="foot-row">
            {PAGES.filter((p) => p.group === "System").map((p) => (
              <button
                key={p.id}
                className={`foot-btn ${page === p.id ? "foot-on" : ""}`}
                aria-current={page === p.id ? "page" : undefined}
                title={p.label}
                aria-label={p.label}
                onClick={() => {
                  setSetupTab("general");
                  navigate(p.id);
                }}
              >
                {p.icon}
                {p.id === "setup" && setupNeeded && <span className="foot-badge" title="Setup needs attention" />}
                {p.id === "updates" && update?.available && <span className="foot-badge" title={`Version ${update.available} available`} />}
              </button>
            ))}
            <button className="foot-btn" title="Floating widget" aria-label="Floating widget" onClick={() => toggleWidget()}>
              <PinIcon />
            </button>
          </div>
        </div>
      </nav>

      <main className="content">
        <header className="page-head">
          <div>
            <h1>{current.label}</h1>
            <p className="muted">{current.subtitle}</p>
          </div>
        </header>

        {error && <p className="callout callout-error" role="alert">Couldn't read usage: {error}</p>}
        {openSessionId ? (
          <SessionPage id={openSessionId} data={data} onBack={() => setOpenSessionId(null)} />
        ) : page === "setup" ? (
          <SetupView initialTab={setupTab} status={hooks} setStatus={setHooks} recheck={recheck} sources={data?.sources ?? []} />
        ) : page === "updates" ? (
          <UpdatesCard initial={update} />
        ) : page === "sessions" ? (
          <SessionsView initialProject={project} initialQuery={query} onOpen={setOpenSessionId} />
        ) : page === "graph" ? (
          <GraphView
            data={data}
            onProject={(name) => {
              setOpenProject(name);
              setPage("projects");
            }}
            onSession={setOpenSessionId}
          />
        ) : page === "work" ? (
          <WorkspaceView tasks={agentTasks} onChange={loadAgentTasks} focus={nav} />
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
        ) : page === "home" ? (
          <HomeView data={data} tasks={agentTasks} onNavigate={navigate} onOpenSession={setOpenSessionId} />
        ) : page === "live" ? (
          <LiveView data={data} hooksMissing={!!hooks && hooks.missing.some((m) => m !== "StatusLine")} statusLineOn={!!hooks && !hooks.missing.includes("StatusLine")} onSettings={() => { setSetupTab("agents"); setPage("setup"); }} onRefresh={reload} onOpenSession={setOpenSessionId} />
        ) : page === "insights" ? (
          <InsightsView data={data} onOpenGithub={() => navigate("github")} />
        ) : (
          <HistoryView data={data} onOpenGithub={() => navigate("github")} />
        )}
      </main>
    </div>
  );
}
