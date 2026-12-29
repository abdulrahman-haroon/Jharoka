import { TimelineView } from "./views/TimelineView";
import { StudioView } from "./views/StudioView";
import { STUDIO_EVENT } from "./features/studio";
import "./studio.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { gigabytes, useMachine } from "./features/machine";
import { hubOf, PAGES, TAB_LABELS, type PageId } from "./features/pages";
import { useStored } from "./features/useStored";
import { claudeCatalog, claudeModels, type ClaudeModelInfo, refreshUsage as refreshUsageNow, autoCheckEnabled, backgroundTasks, checkUpdate, claudePlugins, getSettings, hookStatus, markSessionChecked, takeNav, taskList, toggleWidget, useDashboard, voiceContext, workspaceProjects, projectGroups, type Groups, type AgentTask, type BackgroundTask, type HookStatus, type Nav, type Project, type UpdateInfo, type VoiceSettings } from "./api";
import { RefreshIcon, PlugIcon, PlusIcon, SpinIcon } from "./components/Icons";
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
import { LocalView } from "./views/LocalView";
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
import { CodeView } from "./views/CodeView";
import { CodeChat } from "./components/code/CodeChat";
import { CODE_EVENT, openCode } from "./features/code";
import { LOCAL_EVENT } from "./features/localModels";
import { Palette } from "./components/Palette";
import { TitleBar } from "./components/ide/TitleBar";
import { Sidebar } from "./components/ide/Sidebar";
import { Tabs, tabKey, type ChatTab, type TabItem } from "./components/ide/Tabs";
import { ProjectMark } from "./components/ProjectMark";
import { arrange, moveTo } from "./features/tabOrder";
import { useBackForward } from "./features/useBackForward";
import { CloseDialog } from "./components/ide/CloseDialog";
import { dropDraft, hasDraft } from "./features/drafts";
import { Meter, usageTitle } from "./components/ide/Meter";
import { ViewSwitch, useHomeView } from "./components/HomeSwitch";
import { AddProjectDialog } from "./components/AddProjectDialog";
import { buildGroups, useGroupPick } from "./features/groups";
import { claudeFiveHour, claudeWeek, projectInfos } from "./features/projects";
import { hotkeyLabel, useVoiceView, type VoiceInfo } from "./features/voice";
import { money } from "./format";
import { AgentIcon, providerName } from "./components/Agents";
import { ProjectGroupLabel } from "./features/projectOptions";

const MAX_TABS = 8;

const NARROW = "(max-width: 900px)";
const CHATS_KEY = "agentpulse.chatTabs";

function readList(json: string): string[] {
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function savedChats(): ChatTab[] {
  try {
    const list = JSON.parse(localStorage.getItem(CHATS_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((t): t is ChatTab => typeof t?.project === "string" && typeof t?.title === "string" && !!t.session).slice(-MAX_TABS) : [];
  } catch {
    return [];
  }
}

export default function Dashboard() {
  const [page, setPage] = useState<PageId>("home");
  const [homeView, setHomeView] = useHomeView();
  const [fast, setFast] = useState(false);
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [setupTab, setSetupTab] = useState<"general" | "voice" | "agents">("agents");
  const [openSessionId, setOpenSessionId] = useState<string | null>(null);
  const [details, setDetails] = useState({ id: "", title: "" });
  const onDetails = useCallback((id: string, title: string) => setDetails({ id, title }), []);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [cockpit, setCockpit] = useState<CockpitTarget>({ project: "", task: null, session: null, seq: 0 });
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

  const openCockpit = useCallback((name: string, target: { task?: string | null; session?: string | null; fresh?: boolean } = {}) => {
    setOpenSessionId(null);
    setMenu(false);
    setCockpit((c) => ({ project: name, task: target.task ?? null, session: target.session ?? null, fresh: target.fresh, seq: c.seq + 1 }));
    setPage("cockpit");
  }, []);
  const showInCode = useCallback((name: string, target: { task?: string | null; session?: string | null; fresh?: boolean } = {}) => {
    setCockpit((c) => ({ project: name, task: target.task ?? null, session: target.session ?? null, fresh: target.fresh, seq: c.seq + 1 }));
    if (localStorage.getItem("agentpulse.codeProject") !== name) openCode({ project: name });
  }, []);

  useEffect(() => {
    const show = () => { setOpenSessionId(null); setMenu(false); setPage("code"); };
    window.addEventListener(CODE_EVENT, show);
    return () => window.removeEventListener(CODE_EVENT, show);
  }, []);
  useEffect(() => {
    const show = () => { setOpenSessionId(null); setPage("studio"); };
    window.addEventListener(STUDIO_EVENT, show);
    return () => window.removeEventListener(STUDIO_EVENT, show);
  }, []);

  useEffect(() => {
    const show = () => { setOpenSessionId(null); setMenu(false); setPage("local"); };
    window.addEventListener(LOCAL_EVENT, show);
    return () => window.removeEventListener(LOCAL_EVENT, show);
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
  useEffect(() => { if (autoCheckEnabled()) checkUpdate().then(setUpdate).catch(() => {}); }, []);

  const [sideOff, setSideOff] = useState(() => localStorage.getItem("agentpulse.sideOff") === "1");
  const toggleSide = useCallback(() => setSideOff((off) => { localStorage.setItem("agentpulse.sideOff", off ? "0" : "1"); return !off; }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== "k" && key !== "b") return;
      e.preventDefault();
      if (key === "k") setMenu((m) => !m);
      else toggleSide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSide]);
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const media = matchMedia(NARROW);
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const collapsed = sideOff || narrow;
  const foldSide = useCallback((folded: boolean) => { localStorage.setItem("agentpulse.sideOff", folded ? "1" : "0"); setSideOff(folded); }, []);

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
  const groupLabelOf = useCallback((name: string) => {
    const key = infos.find((p) => p.name === name)?.group;
    return groups.find((x) => x.key === key)?.label ?? "";
  }, [infos, groups]);
  const groupPick = groups.some((x) => x.key === group) ? group : "";
  const voiceProject = (page === "cockpit" || page === "code" ? cockpit.project : "") || [...agentTasks].reverse().find((x) => x.status === "idle")?.project || infos[0]?.name || null;
  const ownsMic = (page === "home" || page === "cockpit" || page === "code") && !openSessionId;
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
  const codex = data?.limits.filter((l) => l.provider === "codex") ?? [];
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
    if (id === "setup") setSetupTab("agents");
    if (id === "cockpit") { openCockpit(cockpit.project || infos[0]?.name || "", cockpit); return; }
    setPage(id as PageId);
  };

  const [workMode, setWorkMode] = useStored("agentpulse.workMode", "cockpit");
  useEffect(() => { if (page === "cockpit" || page === "code") setWorkMode(page); }, [page, setWorkMode]);
  const showCode = () => {
    const name = cockpit.project || infos[0]?.name;
    setMenu(false);
    setOpenSessionId(null);
    if (name && localStorage.getItem("agentpulse.codeProject") !== name) openCode({ project: name });
    else setPage("code");
  };
  const showChat = () => {
    const name = localStorage.getItem("agentpulse.codeProject");
    if (name && name !== cockpit.project && infos.some((p) => p.name === name)) openCockpit(name);
    else navigate("cockpit");
  };
  const current = PAGES.find((p) => p.id === page)!;
  const hub = hubOf(page)!;
  const cockpitProject = cockpit.project || infos[0]?.name || "";
  const [chats, setChats] = useState<ChatTab[]>(savedChats);
  useEffect(() => { try { localStorage.setItem(CHATS_KEY, JSON.stringify(chats)); } catch { return; } }, [chats]);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const [tabOrder, setTabOrder] = useStored("agentpulse.tabOrder", "[]");
  const [pins, setPins] = useStored("agentpulse.tabPins", "[]");
  const [selected, setSelected] = useState("");
  const renameTab = useRef<(from: string, to: string) => void>(() => {});
  const lastSelected = useRef("");
  const onSelected = useCallback((tab: ChatTab | null) => {
    const previous = lastSelected.current;
    lastSelected.current = tab ? tabKey(tab) : "";
    setSelected(lastSelected.current);
    const used = (t: ChatTab) => !!(t.task || t.session) || tabKey(t) === lastSelected.current || hasDraft(tabKey(t));
    if (!tab) { setChats((all) => all.filter(used)); return; }
    setCockpit((c) => ({ ...c, project: tab.project, task: tab.task, session: tab.task ? null : tab.session, fresh: !tab.task && !tab.session }));
    const place = (all: ChatTab[]) => {
      let shown = tab;
      const at = all.findIndex((t) => tabKey(t) === tabKey(tab) || (!!tab.session && t.session === tab.session));
      const blank = previous === `new:${tab.project}` ? all.findIndex((t) => tabKey(t) === previous) : -1;
      if (at < 0 && blank >= 0) return all.map((t, i) => (i === blank ? tab : t));
      if (at < 0) return [...all, tab].slice(-MAX_TABS);
      const agent = tab.agent ?? all[at].agent;
      if (shown.title === "Conversation") shown = { ...shown, title: all[at].title };
      if (all[at].title === shown.title && all[at].agent === agent && tabKey(all[at]) === tabKey(shown)) return all;
      return all.map((t, i) => (i === at ? { ...shown, agent } : t));
    };
    const known = chatsRef.current.find((t) => tabKey(t) === tabKey(tab) || (!!tab.session && t.session === tab.session)) ?? chatsRef.current.find((t) => previous === `new:${tab.project}` && tabKey(t) === previous);
    if (known && tabKey(known) !== tabKey(tab)) renameTab.current(tabKey(known), tabKey(tab));
    setChats((all) => place(all).filter(used));
  }, []);
  const openChat = (tab: ChatTab) => {
    const task = agentTasks.some((t) => t.id === tab.task) ? tab.task : null;
    openCockpit(tab.project, { task, session: tab.session, fresh: !task && !tab.session });
  };
  const [closing, setClosing] = useState<ChatTab | null>(null);
  const here = page === "cockpit" && !openSessionId ? chats.find((t) => tabKey(t) === selected) : undefined;
  const hereKey = openSessionId ? `session:${openSessionId}` : page !== "cockpit" ? page : here ? `chat:${here.session ?? tabKey(here)}` : "";
  useBackForward(hereKey, { page, session: openSessionId, chat: here ?? null }, (to) => {
    if (to.session) { setMenu(false); setPage(to.page); setOpenSessionId(to.session); }
    else if (to.chat) openChat(chats.find((t) => tabKey(t) === tabKey(to.chat!) || (!!to.chat!.session && t.session === to.chat!.session)) ?? to.chat);
    else navigate(to.page);
  });
  const shownTab = (page === "cockpit" || page === "code") && !openSessionId ? chats.find((t) => tabKey(t) === selected) : undefined;
  const shownChat = shownTab?.session ?? agentTasks.find((t) => t.id === shownTab?.task)?.session_id;
  useEffect(() => {
    if (shownChat && document.hasFocus() && data?.unchecked.includes(shownChat)) markSessionChecked(shownChat).then(reload).catch(() => {});
  }, [shownChat, data]);
  const draftKeys = (tab: ChatTab) => [tab.task, tab.session && `row:${tab.session}`, !tab.task && !tab.session && `new:${tab.project}`].filter((k): k is string => !!k);
  const chatInCode = (tab: ChatTab) => {
    const task = agentTasks.some((t) => t.id === tab.task) ? tab.task : null;
    setCockpit((c) => ({ project: tab.project, task, session: tab.session, fresh: !task && !tab.session, seq: c.seq + 1 }));
    openCode({ project: tab.project, chat: true });
  };
  const inCode = page === "code" && !openSessionId;
  const closeChat = (tab: ChatTab) => (draftKeys(tab).some(hasDraft) ? setClosing(tab) : removeChat(tab));
  const removeChat = (tab: ChatTab) => {
    draftKeys(tab).forEach(dropDraft);
    setClosing(null);
    setChats((all) => all.filter((t) => tabKey(t) !== tabKey(tab)));
    if (selected !== tabKey(tab)) return;
    const next = chats.find((t) => tabKey(t) !== tabKey(tab));
    if (inCode && next) chatInCode(next);
    else if (inCode || page === "cockpit") navigate("home");
  };

  const detailsTab = (name: string) => ({ id: "session", label: name ? `Details · ${name}` : "Chat details", title: name ? `Details of the chat: ${name}` : "Chat details", icon: null });
  const pinnedTabs = readList(pins);
  const openOrder = readList(tabOrder);
  const agentOf = (t: ChatTab) => agentTasks.find((a) => a.id === t.task)?.agent ?? data?.sessions.find((s) => s.id === t.session)?.provider ?? t.agent;
  const candidates: TabItem[] = [
    ...chats.map((t) => ({ id: tabKey(t), label: t.title, title: `${t.project}: ${t.title}`, icon: <><ProjectMark project={t.project} />{agentOf(t) && <span className="tab-agent" role="img" aria-label={providerName(agentOf(t)!)}><AgentIcon provider={agentOf(t)!} /></span>}</> })),
    ...(openSessionId ? [detailsTab(details.id === openSessionId ? details.title : "")] : []),
  ];
  const tabIds = arrange(candidates.map((t) => t.id), openOrder, pinnedTabs);
  const tabItems = tabIds.map((id) => candidates.find((t) => t.id === id)!);
  useEffect(() => {
    const fresh = tabIds.filter((id) => !openOrder.includes(id));
    if (fresh.length) setTabOrder(JSON.stringify([...openOrder, ...fresh].slice(-60)));
  }, [tabIds.join("\n")]);
  renameTab.current = (from, to) => {
    setTabOrder(JSON.stringify(readList(tabOrder).map((id) => (id === from ? to : id))));
    setPins(JSON.stringify(readList(pins).map((id) => (id === from ? to : id))));
  };
  const openTab = (id: string) => {
    const chat = chats.find((t) => tabKey(t) === id);
    if (chat) (inCode ? chatInCode : openChat)(chat);
  };
  const closeTab = (id: string) => {
    const chat = chats.find((t) => tabKey(t) === id);
    if (pinnedTabs.includes(id)) setPins(JSON.stringify(pinnedTabs.filter((p) => p !== id)));
    if (chat) closeChat(chat);
    else setOpenSessionId(null);
  };
  const closeMany = (ids: string[], keep: string) => {
    const gone = new Set(ids.filter((id) => !chats.some((t) => tabKey(t) === id && draftKeys(t).some(hasDraft))));
    const shown = openSessionId ? "session" : page === "cockpit" || page === "code" ? selected : page;
    setChats((all) => all.filter((t) => !gone.has(tabKey(t))));
    if (gone.has("session")) setOpenSessionId(null);
    if (gone.has(shown)) openTab(keep);
  };
  const pinTab = (id: string) => setPins(JSON.stringify(pinnedTabs.includes(id) ? pinnedTabs.filter((p) => p !== id) : [...pinnedTabs, id]));
  const moveTab = (id: string, target: string) => setTabOrder(JSON.stringify(moveTo(tabIds, id, target)));
  const newTask = () => {
    if (!inCode) return openCockpit(voiceProject || cockpitProject, { fresh: true });
    const name = localStorage.getItem("agentpulse.codeProject") || voiceProject || cockpitProject;
    setCockpit((c) => ({ project: name, task: null, session: null, fresh: true, seq: c.seq + 1 }));
    openCode({ project: name, chat: true });
  };

  const phase = voice.view?.phase ?? "idle";
  const micChip = !voiceSettings?.enabled
    ? { cls: "", text: "Voice off", title: "Turn on voice input in Settings" }
    : phase === "listening"
      ? { cls: "sh-chip-live", text: "Listening", title: "The microphone is on" }
      : phase === "working"
        ? { cls: "sh-chip-busy", text: "Understanding", title: "Turning your words into a command" }
        : { cls: "", text: `${voiceSettings.mode === "toggle" ? "Press" : "Hold"} ${hotkeyLabel(voiceSettings.hotkey)}`, title: "Talk to Jharoka from anywhere in Windows" };

  const fullBleed = !openSessionId && (page === "home" || page === "cockpit" || page === "code");
  const onHome = fullBleed && page === "home";
  const live = data ? Math.max(data.needs_you, data.approvals.length) || undefined : undefined;
  const badges: Record<string, number | "dot" | undefined> = { home: live, live, review: data?.unchecked.length || undefined, cockpit: taskPending || undefined, setup: setupNeeded ? "dot" as const : undefined, updates: update?.available ? "dot" as const : undefined };
  const refreshAll = () => { reload(); loadAgentTasks(); };

  return (
    <ProjectGroupLabel.Provider value={groupLabelOf}><ModelCatalog.Provider value={seenModels}><ClaudeCatalog.Provider value={catalog}>
    <div className={`shell ${collapsed ? "side-off" : ""}`}>
      <TitleBar onSearch={() => setMenu(true)}>
        {!openSessionId && hub.label === "Home" && (
          <ViewSwitch label="Home view" value={page === "home" ? homeView : page} options={[["worklist", "Worklist"], ["orbit", "Orbit"], ["live", "Live", live], ["review", "Review", data?.unchecked.length]] as const} onPick={(id) => { if (id === "live" || id === "review") navigate(id); else { setHomeView(id); navigate("home"); } }} />
        )}
        {!openSessionId && hub.label === "Workspace" && (
          <ViewSwitch label="Workspace view" value={page} options={[["cockpit", "Chat"], ["code", "Code"]] as const} onPick={(id) => (id === "code" ? showCode() : showChat())} />
        )}
        <button type="button" className="ide-new" title="Start a new task" onClick={newTask}><PlusIcon size={13} />New task</button>
      </TitleBar>
      <Sidebar
        collapsed={collapsed}
        onToggle={toggleSide}
        onFold={foldSide}
        pages={PAGES}
        current={openSessionId ? "" : page}
        badges={badges}
        onPage={(id) => (id === "cockpit" && workMode === "code" ? showCode() : navigate(id))}
        onWidget={() => toggleWidget()}
      />
      <div className="sh-slot"><SetupBar setup={setup} onOpen={setWizard} /></div>

      <div className="ide-main">
        {closing && <CloseDialog title={closing.title} onKeep={() => setClosing(null)} onClose={() => removeChat(closing)} />}
        {tabItems.length > 0 && <Tabs
          items={tabItems}
          pinned={pinnedTabs}
          active={openSessionId ? "session" : page === "cockpit" || page === "code" ? selected : page}
          onOpen={openTab}
          onClose={closeTab}
          onCloseMany={closeMany}
          onPin={pinTab}
          onMove={moveTab}
        />}
        <div className="ide-body">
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
          onTimeline={() => navigate("timeline")}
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
          onChat={openCockpit}
          voice={voice}
          onAdd={(mode) => setAdding(mode)}
          onChange={loadAgentTasks}
          onRefresh={() => { reload(); loadAgentTasks(); loadProjects(); }}
          onProjectsChange={loadProjects}
          onSelected={onSelected}
        />
      )}
      {fullBleed && page === "code" && <CodeView onAdd={() => setAdding("add")} infos={infos} fallback={cockpitProject} chat={(name) => (
        <CodeChat
          project={name}
          target={cockpit}
          data={data}
          tasks={agentTasks}
          projects={infos}
          rawProjects={projects}
          groups={groups}
          onChat={showInCode}
          voice={voice}
          onAdd={(mode) => setAdding(mode)}
          onChange={loadAgentTasks}
          onRefresh={() => { reload(); loadAgentTasks(); loadProjects(); }}
          onProjectsChange={loadProjects}
          onSelected={onSelected}
        />
      )} />}
      {!fullBleed && (
        <main className="content sh-page">
          <header className="page-head">
            <div>
              <h1>{openSessionId ? "Chat details" : hub.label === "Home" ? current.label : hub.label}</h1>
              {!openSessionId && <p className="muted">{current.subtitle}</p>}
            </div>
          </header>
          {!openSessionId && hub.label !== "Home" && hub.pages.length > 1 && (
            <nav className="hub-tabs" aria-label={hub.label}>
              {hub.pages.map((id) => (
                <button key={id} type="button" aria-current={page === id ? "page" : undefined} onClick={() => navigate(id)}>
                  {TAB_LABELS[id] ?? PAGES.find((p) => p.id === id)!.label}
                  {typeof badges[id] === "number" && <span className="ide-badge">{badges[id]}</span>}
                  {badges[id] === "dot" && <span className="ide-dot" role="img" aria-label="needs attention" />}
                </button>
              ))}
            </nav>
          )}
          {error && <p className="callout callout-error" role="alert">Couldn't read usage: {error}</p>}
          {openSessionId ? (
            <SessionPage onTitle={onDetails} id={openSessionId} data={data} onBack={() => setOpenSessionId(null)} />
          ) : page === "setup" ? (
            <SetupView onGuide={() => setWizard(0)} initialTab={setupTab} status={hooks} setStatus={setHooks} recheck={recheck} sources={data?.sources ?? []} />
          ) : page === "local" ? (
            <LocalView />
          ) : page === "updates" ? (
            <UpdatesCard initial={update} />
          ) : page === "sessions" ? (
            <SessionsView initialProject={project} initialQuery={query} onOpen={setOpenSessionId} />
          ) : page === "graph" ? (
            <GraphView data={data} onProject={(name) => { setOpenProject(name); setPage("projects"); }} onSession={setOpenSessionId} />
          ) : page === "start" ? (
            <StartView />
          ) : page === "timeline" ? (
            <TimelineView onOpenChat={(project, session) => openCockpit(project, { session })} onSearchChats={(q) => { setProject(""); setQuery(q); setPage("sessions"); }} />
          ) : page === "studio" ? (
            <StudioView />
          ) : page === "github" ? (
            <GithubView />
          ) : page === "compare" ? (
            <CompareView prefill={target} />
          ) : page === "recap" ? (
            <RecapView />
          ) : page === "report" ? (
            <ReportView />
          ) : page === "projects" ? (
            <ProjectsView onAdd={() => setAdding("add")} data={data} selected={openProject} onSelect={setOpenProject} onOpenSession={setOpenSessionId} />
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

        </div>
      </div>

      <footer className="ide-status">
        {needs > 0 && <button type="button" className="sh-stat sh-stat-need" onClick={() => navigate("home")}>{needs} need{needs === 1 ? "s" : ""} you</button>}
        <span className="sh-stat" role="status" aria-live="polite">{working > 0 ? <><span className="sh-dot sh-work" aria-hidden="true" />{working} working</> : needs === 0 && data ? "All quiet" : ""}</span>
        {machine && <span className="sh-stat sh-wide"><Meter label="CPU" value={machine.cpu_percent} title={`Processor: ${machine.cpu_percent ?? "measuring"}%`} /><Meter label="RAM" value={machine.memory_percent} title={`Memory: ${gigabytes(machine.memory_used_mb)} of ${gigabytes(machine.memory_total_mb)}`} /></span>}
        {tasks.length > 0 && (
          <span className="sh-bg-task sh-stat" role="status" title="Jharoka is working in the background">
            <SpinIcon size={12} />
            <span>{tasks[0].label}{tasks[0].total > 0 ? ` ${tasks[0].done}/${tasks[0].total}` : "…"}{tasks.length > 1 ? ` +${tasks.length - 1}` : ""}</span>
          </span>
        )}
        <span className="sh-grow" />
        {five && (
          <span className="sh-stat sh-hide-s">
            <Meter icon={<AgentIcon provider="claude" size={12} />} label="Claude 5h" value={Math.round(five.used_percent)} estimate={five.estimate} title={usageTitle(five)} resetsAt={five.resets_at} />
            {week && <Meter label="Week" value={Math.round(week.used_percent)} estimate={week.estimate} title={usageTitle(week)} resetsAt={week.resets_at} />}
            <button type="button" className="sh-refresh" onClick={refreshUsage} disabled={refreshing} aria-label="Refresh Claude usage now" title={refreshError || "Ask Claude Code for the real usage now"}>
              {refreshing ? <SpinIcon size={12} /> : <RefreshIcon size={12} />}
            </button>
          </span>
        )}
        {codex.map((l, i) => (
          <span key={l.window} className="sh-stat sh-wide"><Meter icon={i === 0 ? <AgentIcon provider="codex" size={12} /> : undefined} label={i === 0 ? `Codex ${l.window.replace("-hour", "h")}` : l.window.replace("Weekly", "Week")} value={Math.round(l.used_percent)} title={usageTitle(l)} resetsAt={l.resets_at} /></span>
        ))}
        {copilot && <span className="sh-stat sh-wide"><Meter icon={<AgentIcon provider="copilot" size={12} />} label="Copilot" value={Math.round(copilot.used_percent)} estimate={copilot.estimate} title={copilot.detail ?? undefined} /></span>}
        {data && <span className="sh-stat" title="At API prices"><span><b>{money(data.today_cost)}</b> today</span></span>}
        {pluginCount !== null && pluginCount > 0 && (
          <button type="button" className="sh-chip sh-wide" title="The Claude Code plugins that are turned on" onClick={() => setPluginsOpen(true)} aria-label={`${pluginCount} Claude Code plugins`}>
            <PlugIcon size={13} />
            <span>{pluginCount} Claude plugin{pluginCount === 1 ? "" : "s"}</span>
          </button>
        )}
        <button type="button" className={`sh-chip ${micChip.cls}`} title={micChip.title} onClick={() => { if (!voiceSettings?.enabled) { setSetupTab("voice"); navigate("setup"); } }} aria-label={`Voice: ${micChip.text}`}>
          <span className="sh-dot sh-mic-dot" aria-hidden="true" />
          <span className="sh-wide">{micChip.text}</span>
        </button>
      </footer>

      {menu && <Palette
        onClose={() => setMenu(false)}
        pages={PAGES}
        projects={infos}
        onPage={navigate}
        onProject={openCockpit}
        onChat={(row) => (row.saved ? (setMenu(false), setOpenSessionId(row.id)) : openCockpit(row.project, { session: row.id }))}
        onAdd={() => setAdding("add")}
        onWidget={toggleWidget}
        onSidebar={toggleSide}
      />}
      {adding && (
        <AddProjectDialog
          focus={adding}
          onClose={() => { setAdding(null); loadProjects(); }}
          onAdded={(name) => { setAdding(null); setGroup(""); loadProjects(); if (name) openCockpit(name); }}
        />
      )}
      {pluginsOpen && <PluginsModal onClose={() => setPluginsOpen(false)} onSettings={() => { navigate("setup"); setSetupTab("agents"); }} />}
      {wizard !== null && setup.ready && (
        <Wizard setup={setup} hooks={hooks} setHooks={setHooks} start={wizard} onClose={() => { setup.finish(); setup.postpone(); setWizard(null); setup.refresh(); }} onSettings={(tab) => { navigate("setup"); setSetupTab(tab === "notifications" ? "general" : tab); }} />
      )}
    </div>
    </ClaudeCatalog.Provider></ModelCatalog.Provider></ProjectGroupLabel.Provider>
  );
}
