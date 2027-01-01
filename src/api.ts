import type { ReferenceEntry } from "./features/references";
import type { ChatProject } from "./features/changes";
import { rememberSent } from "./features/sentImages";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { publishMarks, publishRows } from "./features/marks";

// Mirrors stats::Dashboard in src-tauri/src/stats.rs.
export type NameValue = { name: string; cost: number; tokens: number };
export type DayPoint = { date: string; cost: number; tokens: number; requests: number };
export type SessionState = "working" | "needs_you" | "done" | "idle";
export type Provider = "claude" | "codex" | "copilot" | "local";
export const isLocalModel = (model: string | null | undefined) => !!model && !model.includes("claude") && /[:/]/.test(model);
const shownAs = <T extends { provider: Provider; model?: string | null }>(s: T): T => (s.provider === "claude" && isLocalModel(s.model) ? { ...s, provider: "local" } : s);
export type TaskAgent = Provider;
/** A sub-agent (Claude Code Task/Agent tool, Copilot subagent) working for a session. */
export type Agent = {
  id: string;
  kind: string;
  description: string;
  background: boolean;
  running: boolean;
  started: string | null;
  last_active: string | null;
  cost: number;
  model: string;
};
/** Plan usage an agent reports about itself (Codex). Real numbers, not estimates. */
/** `detail`: e.g. "$314 of $500"; `as_of`: when the agent last reported it; `estimate`: computed by AgentPulse, not reported. */
export type PlanLimit = { provider: Provider; window: string; used_percent: number; resets_at: string | null; detail: string | null; as_of: string | null; estimate: boolean };
export type Source = { provider: Provider; label: string; path: string; found: boolean };
export type CreditUsage = { used: number; partial: boolean };
export type Session = {
  id: string;
  title: string;
  project: string;
  state: SessionState;
  message: string;
  started: string;
  last_active: string;
  /** When the current state began; null when hooks aren't connected. */
  state_since: string | null;
  cost: number;
  requests: number;
  ai_credits: CreditUsage | null;
  model: string;
  /** "cli", "claude-vscode", ... */
  entrypoint: string;
  provider: Provider;
  /** Running first, then the most recent finished ones. */
  agents: Agent[];
  agents_running: number;
  agents_total: number;
  /** Background commands still running. */
  background: { label: string; started: string }[];
  has_terminal: boolean;
  muted: "session" | "project" | null;
  /** Shown as idle because its terminal or process is gone, or because you stopped it from here. */
  closed: "closed" | "stopped" | "quiet" | null;
  /** Jharoka can end this terminal session's Claude Code process. */
  can_stop: boolean;
  /** The agent stopped because a usage limit ran out. `reset`: the window is over, so it can go on. */
  limit: { kind: string; resets_at: string | null; reset: boolean } | null;
};
export type Reply = {
  session_id: string;
  status: "running" | "done" | "error" | "cancelled";
  text: string;
  activity: string[];
  cost_usd: number | null;
  denied: string[];
  error: string;
};
export type PermissionMode = "default" | "acceptEdits" | "plan";
export type Approval = {
  request_id: string;
  session_title: string;
  project: string;
  tool_name: string;
  summary: string;
  detail: string;
  expires_at: string;
};
export type Dashboard = {
  today_cost: number;
  month_cost: number;
  today_tokens: number;
  today_requests: number;
  today_sessions: number;
  yesterday_cost_by_now: number;
  burn_rate_per_hour: number;
  cache_saved_today: number;
  top_session_today: NameValue | null;
  models_today: NameValue[];
  daily: DayPoint[];
  projects: NameValue[];
  heatmap: number[][];
  sessions: Session[];
  needs_you: number;
  working: number;
  replies: Reply[];
  approvals: Approval[];
  asks: (TaskRequest & { task: string; project: string })[];
  agents_running: number;
  limits: PlanLimit[];
  claude_calibrated: boolean;
  claude_status: { seen_at: string | null; has_rate_limits: boolean; fields: string[] } | null;
  providers_today: NameValue[];
  sources: Source[];
  sound_enabled: boolean;
  /** Sessions that finished and haven't been checked yet (badge). */
  unchecked: string[];
};
// Mirrors stats::SessionRow.
export type SessionRow = {
  id: string;
  title: string;
  project: string;
  started: string;
  last_active: string;
  active_secs: number;
  requests: number;
  cost: number;
  tokens: number;
  context_tokens: number;
  ai_credits: CreditUsage | null;
  model: string;
  entrypoint: string;
  last_prompt: string;
  provider: Provider;
  /** Only the saved copy is left, so it can't be opened. */
  saved: boolean;
  marks: Marks;
};
// Mirrors library::Marks.
export type Marks = { name: string; note: string; tags: string[]; pinned: boolean; archived: boolean };
export type Message = { role: "you" | "agent"; text: string; at: string };
let history: Promise<SessionRow[]> | null = null;
export const sessionHistory = () => (history ??= invoke<SessionRow[]>("session_history").then((list) => { const rows = list.map(shownAs); publishRows(rows); return rows; }).finally(() => { history = null; }));
export const lastReply = (id: string) => invoke<string>("last_reply", { id });
export type ThreadMessage = Message & { steps: TaskItem[]; images: number };
export type ChatPath = { project: string | null; file: string | null; media: string | null; text: string | null; truncated: boolean };
export const chatMedia = (id: string, path: string) => invoke<ArrayBuffer>("chat_media", { id, path });
export const projectMedia = (project: string, path: string) => invoke<ArrayBuffer>("project_media", { project, path });
export const chatPath = (id: string, path: string) => invoke<ChatPath>("chat_path", { id, path });
export const sessionImages = (id: string, at: string) => invoke<string[]>("session_images", { id, at });
export const readSessionThread = (id: string) => invoke<{ messages: ThreadMessage[]; hidden: number }>("read_session_thread", { id });
export const readAgentThread = (session: string, agent: string) => invoke<{ messages: ThreadMessage[]; hidden: number }>("read_agent_thread", { session, agent });
export const readSession = (id: string) => invoke<{ messages: Message[]; hidden: number }>("read_session", { id });
export const searchConversations = (query: string) => invoke<{ id: string; snippet: string }[]>("search_conversations", { query });
export const handoff = (id: string) => invoke<string>("handoff", { id });
export const handoffAi = (id: string, write: boolean, agent: string, model: string, effort: string) => invoke<{ text: string; tokens: number }>("handoff_ai", { id, write, agent, model, effort });
export const setMarks = (id: string, marks: Marks) => invoke<Marks>("set_marks", { id, marks }).then((saved) => { publishMarks(id, saved); return saved; });
export const saveMarks = (id: string, patch: Partial<Marks>) => sessionHistory().then((rows) => setMarks(id, { ...(rows.find((r) => r.id === id)?.marks ?? { name: "", note: "", tags: [], pinned: false, archived: false }), ...patch }));
/** key: "session:<id>" or "project:<name>". minutes: 0 = until unmuted, null = unmute. */
export const setMute = (key: string, minutes: number | null) => invoke("set_mute", { key, minutes });
export const sessionChanges = (id: string) => invoke<string[]>("session_changes", { id });
export type Recap = {
  projects: {
    name: string;
    cost: number;
    requests: number;
    active_secs: number;
    waited_secs: number;
    files: string[];
    sessions: { id: string; title: string; provider: Provider; cost: number; active_secs: number }[];
  }[];
  waited_secs: number;
  waits: number;
};
export const dayRecap = (date: string) => invoke<Recap>("day_recap", { date });
export type Span = { from: number; to: number; kind: "work" | "wait" };
/** Today per session id: when the agent worked and when it waited for you (Unix seconds). */
export type DayActivity = Record<string, Span[]>;
export const dayActivity = () => invoke<DayActivity>("day_activity");
export type Collision = { sessions: [string, string]; files: string[] };
export const editCollisions = () => invoke<Collision[]>("edit_collisions");
export const deleteSavedCopies = () => invoke<number>("delete_saved_copies");

export type HookStatus = {
  installed: string[];
  missing: string[];
  settings_path: string;
  /** Present right after connect/disconnect when settings.json was backed up. */
  backup_path: string | null;
  heard: boolean;
  trusted: boolean;
};

/** Polls the dashboard command; skips a tick if the previous call is still running. */
export function useDashboard(intervalMs: number) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await invoke<Dashboard>("dashboard");
      setData({ ...next, sessions: next.sessions.map(shownAs) });
      setError(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setError(String(e));
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, intervalMs);
    return () => clearInterval(t);
  }, [load, intervalMs]);

  return { data, error, updatedAt, reload: load };
}

export const toggleWidget = () => invoke("toggle_widget");
export const openDashboard = () => invoke("open_dashboard");
export const testSound = (kind: "done" | "needs_you") => invoke("test_sound", { kind });
export const setSound = (enabled: boolean) => invoke<boolean>("set_sound", { enabled });
export const markAllChecked = () => invoke("mark_all_checked");
export const openSession = (id: string) => invoke("open_session", { id });
/** Project folder in VS Code (brings an open window forward). Any agent; never starts one. */
export const continueAfterLimit = (id: string) => invoke("continue_after_limit", { id });
export type ShortcutInfo = { action: string; keys: string; active: boolean };
export const shortcuts = () => invoke<ShortcutInfo[]>("shortcuts");
export type Changes = { stat: string; patch: string; truncated: boolean; untracked: string[] };
export const sessionDiff = (id: string) => invoke<Changes>("session_diff", { id });
export const markSessionChecked = (id: string) => invoke("mark_session_checked", { id });
export type BakeRun = { agent: StartAgent; branch: string; path: string; exists: boolean; state: SessionState | ""; sessions: number; cost: number; credits: number | null; active_secs: number; requests: number; files: number; insertions: number; deletions: number };
export type Bakeoff = { id: string; task: string; repo: string; base: string; created: string; kept: StartAgent | null; runs_view: BakeRun[] };
export const bakeoffStart = (project: string, task: string, agents: StartAgent[]) => invoke("bakeoff_start", { project, task, agents });
export const bakeoffList = () => invoke<Bakeoff[]>("bakeoff_list");
export const bakeoffOpen = (id: string, agent: StartAgent) => invoke("bakeoff_open", { id, agent });
export const bakeoffFinish = (id: string, keep: StartAgent | null) => invoke<string>("bakeoff_finish", { id, keep });
export const focusSession = (id: string) => invoke("focus_session", { id });
export const showSession = (id: string) => invoke("show_session", { id });
export type ProjectEditor = { id: string; name: string };
export const availableProjectEditors = () => invoke<ProjectEditor[]>("available_project_editors");
export const openProjectEditor = (project: string, editor: string) => invoke<string>("open_project_editor", { project, editor });
export const sendReply = (id: string, message: string, mode: PermissionMode) => invoke("send_reply", { id, message, mode });
export const cancelReply = (id: string) => invoke("cancel_reply", { id });
export const dismissReply = (id: string) => invoke("dismiss_reply", { id });
/** Claude Code's hooks by default; `"codex"` for Codex's. */
export const hookStatus = (agent?: "codex") => invoke<HookStatus>("hook_status", { agent });
export const connectHooks = (agent?: "codex") => invoke<HookStatus>("connect_hooks", { agent });
export const disconnectHooks = (agent?: "codex") => invoke<HookStatus>("disconnect_hooks", { agent });
export type UpdateInfo = { current: string; available: string | null; notes: string | null };
export const appVersion = () => invoke<string>("app_version");
export const checkUpdate = () => invoke<UpdateInfo>("check_update");
export const installUpdate = () => invoke("install_update");

const AUTO_CHECK_KEY = "agentpulse.autoUpdateCheck";
/** Per-machine preference; defaults to on. Storage can be unavailable, so never throw. */
export function autoCheckEnabled() {
  try {
    return localStorage.getItem(AUTO_CHECK_KEY) !== "off";
  } catch {
    return true;
  }
}
export function setAutoCheck(on: boolean) {
  try {
    localStorage.setItem(AUTO_CHECK_KEY, on ? "on" : "off");
  } catch {
    /* preference just won't persist */
  }
}

// Mirrors settings::Settings in src-tauri/src/settings.rs.
export type PushSettings = {
  enabled: boolean;
  server: string;
  topic: string;
  on_done: boolean;
  on_needs_you: boolean;
  include_details: boolean;
  include_reply: boolean;
};
export type ApprovalSettings = { enabled: boolean; wait_seconds: number };
export type SoundSettings = { enabled: boolean; on_done: boolean; on_needs_you: boolean };
export type CopilotPlan = "" | "pro" | "pro_plus" | "max" | "custom";
export type LimitSettings = { copilot_plan: CopilotPlan; copilot_custom_credits: number; claude_five_hour_usd: number; claude_week_reset: string | null; claude_weekly_usd: number; claude_probe_off: boolean };
export type HistorySettings = { keep: boolean };
export type AlertSettings = {
  stuck_minutes: number;
  daily_budget: number;
  monthly_budget: number;
  project_budget: number;
  limit_percent: number;
  weekly_digest: boolean;
  quiet_enabled: boolean;
  quiet_from: string;
  quiet_to: string;
  quiet_allow_needs_you: boolean;
};
export type GithubSettings = { enabled: boolean; all_accounts: boolean };
export type VoiceSettings = { enabled: boolean; hotkey: string; model: string; mode: "hold" | "toggle"; smart: boolean; auto_start: boolean; auto_end: boolean; follow_up: boolean; assistant_model: "haiku" | "sonnet"; assistant: "claude" | "copilot" | "codex"; assistant_model_other: string; assistant_effort: string };
export type SpeakSettings = { enabled: boolean; engine: "windows" | "piper"; voice: string; piper_voice: "amy" | "ryan" | "jenny" | "alba" | "alan" | "northern"; rate: number; volume: number; on_done: boolean; on_needs_you: boolean; replies: boolean };
export type TtsStatus = { supported: boolean; engine: boolean; voices: { id: string; label: string; installed: boolean }[]; installing: { what: string; done: number; total: number } | null; error: string };
export const ttsStatus = () => invoke<TtsStatus>("tts_status");
export const ttsInstall = (voice: string) => invoke("tts_install", { voice });
export const ttsRemove = () => invoke("tts_remove");
export type Settings = { github: GithubSettings; alerts: AlertSettings; push: PushSettings; approvals: ApprovalSettings; sound: SoundSettings; limits: LimitSettings; history: HistorySettings; voice: VoiceSettings; speak: SpeakSettings; packs: PackSettings; remote_control: boolean; undo_snapshots: boolean; local_models: string[] };
export type PackSettings = { auto: boolean; no_comments: boolean; save_tokens: boolean };
export type PacksView = { preamble_tokens: number; checks: { id: string; command: string; approved: boolean }[]; installed: InstalledPack[] };
export type InstalledPack = { id: string; name: string; description: string; version: string; enabled: boolean; active: string; previous: string[] };
export type PackPreview = { id: string; name: string; version: string; publisher: string; description: string; permissions: string[]; findings: { file: string; what: string; serious: boolean }[]; files: string[]; updates: boolean; hash: string };
export type AskWhen = "always" | "big" | "never";
export type Studio = { rules: string; team: string[]; tools: string[]; when: AskWhen };
export type StudioTool = { id: string; name: string; category: string; description: string; installs: number; tokens: number | null; adds: string[]; ready: boolean; always: boolean };
export type StudioNeed = { title: string; options: StudioTool[]; outside: { name: string; about: string; url: string; command: string }[] };
export type StudioPlan = { size: string; studio: Studio; needs: StudioNeed[]; chosen: StudioTool[]; base_tokens: number; higgsfield: StudioNeed["outside"][number] };
export type StudioIdea = { name: string; why: string; url: string; id: string | null };
export const studioView = () => invoke<{ studio: Studio; tools: StudioTool[] }>("studio_view");
export const studioSave = (studio: Studio) => invoke<Studio>("studio_save", { studio });
export const studioGet = (id: string) => invoke<void>("studio_get", { id });
export const studioSuggest = (prompt: string, loaded: string[] | null = null) => invoke<StudioPlan | null>("studio_suggest", { prompt, loaded });
export const studioResearch = (prompt: string, model: string, effort: string) => invoke<StudioIdea[]>("studio_research", { prompt, model, effort });
export type StudioVerdict = { verdict: "exists" | "partly" | "new"; summary: string; found: StudioIdea[]; questions: string[] };
export const studioExists = (prompt: string, model: string, effort: string) => invoke<StudioVerdict>("studio_exists", { prompt, model, effort });
export type StudioPick = { name: string; line: string; tool: StudioTool | null; outside: StudioNeed["outside"][number] | null };
export type StudioBetter = { prompt: string; words: { term: string; meaning: string }[]; questions: string[]; tools: StudioPick[]; used_tokens: number; setup: { techniques: string[]; rules: string[]; roles: string[]; sub_agents: number; cleanup: boolean } };
export const studioImprove = (project: string, prompt: string, agent: string, model: string, effort: string, session: string | null, choices: string) => invoke<StudioBetter>("studio_improve", { project, prompt, agent, model, effort, session, choices });
export const packsChoose = () => invoke<PackPreview | null>("packs_choose");
export const packsStarter = (id: string) => invoke<PackPreview>("packs_starter", { id });
export const packsDraft = (description: string) => invoke<PackPreview>("packs_draft", { description });
export const packsInstall = (hash: string) => invoke<void>("packs_install", { hash });
export const packsChange = (id: string, action: "enable" | "disable" | "remove" | "rollback") => invoke<void>("packs_change", { id, action });
export type TurnUsage = { input: number | null; cached: number | null; output: number | null; cost_usd: number | null; tools: number; checks_failed: boolean; context: number };
export type WorkflowView = { size: "small" | "medium" | "large"; tokens: number; results: string[]; failed: boolean; skills: string[]; tools: string[] };
export const packsView = (project: string) => invoke<PacksView>("packs_view", { project });
export const packsChecks = (project: string, ids: string[]) => invoke<void>("packs_checks", { project, ids });
export const decidePermission = (requestId: string, allow: boolean, reason: string, answers?: Record<string, string>) =>
  invoke("decide_permission", { requestId, allow, reason, answers });
export type FileChange = { path: string; status: string; add: number; del: number };
export type TurnRow = { id: string; session: string; provider: Provider; project: string; title: string; prompt: string; at: number; model: string; tokens: number; cost: number | null; credits: number | null; check: { label: string; passed: boolean | null; stale: boolean } | null; snapshot: number | null; files: FileChange[]; overlap: boolean; restore: boolean };
export type TimelineJump = { provider: Provider; model: string; version: string; previous: string; ratio: number; tokens: number; previous_tokens: number; turns: number; previous_turns: number; chats: { session: string; title: string; project: string; tokens: number }[] };
export type TimelinePage = { rows: TurnRow[]; total: number; projects: string[]; jump: TimelineJump | null };
export type TimelineFilter = { query: string; project: string; provider: Provider | null; changed: boolean; limit: number };
export const timeline = (filter: TimelineFilter) => invoke<TimelinePage>("timeline", { filter });
export const timelinePatch = (at: number, path: string) => invoke<string>("timeline_patch", { at, path });
export const timelineSince = (at: number) => invoke<string[]>("timeline_since", { at });
export const timelineRestore = (at: number, paths: string[]) => invoke<number>("timeline_restore", { at, paths });
export const getSettings = () => invoke<Settings>("get_settings");
export const saveSettings = (settings: Settings) => invoke<Settings>("save_settings", { settings });
export const testPush = (push: PushSettings) => invoke("test_push", { push });

/** Unguessable ntfy topic from the OS CSPRNG (on ntfy.sh the topic name is the only access control). */
export function randomTopic() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  // 256 % 57 bias is negligible for a 24-char topic (~140 bits).
  return "agentpulse-" + Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export type LocalModel = { name: string; bytes: number; tools: boolean; ready: boolean; loaded: boolean };
export type LocalStatus = { running: boolean; version: string; patched: boolean; exposed: boolean; models: LocalModel[]; shown: string[]; pull: { name: string; status: string; done: number; total: number; error: string; running: boolean; paused: boolean } };
export type LocalFound = { name: string; downloads: number };
export const localStatus = () => invoke<LocalStatus>("local_status");
export const localSearch = (query: string) => invoke<LocalFound[]>("local_search", { query });
export const localPull = (name: string) => invoke<void>("local_pull", { name });
export const localCancel = (pause = false) => invoke<void>("local_cancel", { pause });
export const localShow = (name: string, on: boolean) => invoke<void>("local_show", { name, on });
export const localWarm = (name: string) => invoke<void>("local_warm", { name });
export const localLoad = (name: string, on: boolean) => invoke<void>("local_load", { name, on });
export const localRemove = (name: string) => invoke<void>("local_remove", { name });
export const localOpen = (library: boolean) => invoke<void>("local_open", { library });

export const getAutostart = () => invoke<boolean>("get_autostart");
export const setAutostart = (enabled: boolean) => invoke<boolean>("set_autostart", { enabled });

export type StackRow = { tool: string; version: string; why: string; source: string; date: string };
export type DecisionRecord = { file: string; number: number; title: string; status: string; date: string };
export type ProjectBlueprint = {
  folder_found: boolean;
  has_blueprint: boolean;
  mapping: boolean;
  diagram: import("./components/blueprintLayout").Diagram | null;
  diagram_error: string | null;
  stack: StackRow[];
  decisions: DecisionRecord[];
  sketch: import("./components/blueprintLayout").Diagram | null;
  detected: string[];
};
export const projectBlueprint = (project: string) => invoke<ProjectBlueprint>("project_blueprint", { project });

export type StartAgent = "claude" | "codex" | "copilot";
export type StartAnswers = { idea: string; platforms: string[]; experience: string; extras: string[]; constraints: string };
export const startPrompt = (answers: StartAnswers) => invoke<string>("start_prompt", { answers });
export const startProject = (answers: StartAnswers, folder: string, agent: StartAgent, model: string | null, effort: string | null) =>
  invoke<string>("start_project", { answers, folder, agent, model, effort });
export const mapTarget = (project: string) => invoke<string>("map_target", { project });
export const mapCancel = (project: string) => invoke<boolean>("map_cancel", { project });
export const mapPrompt = () => invoke<string>("map_prompt");
export const mapProject = (project: string, agent: StartAgent) => invoke<string>("map_project", { project, agent });

export const calibrateClaude = (fiveHourPercent: number | null, weeklyPercent: number | null, weeklyResets: string | null) =>
  invoke<Settings>("calibrate_claude", { fiveHourPercent, weeklyPercent, weeklyResets });

export type GithubStats = { signed_in: string[]; active: string | null; profiles: import("./githubStats").Profile[]; repos: import("./githubStats").Repo[]; since: string; fetched_at: string; checked: number; unmatched: string[] };
export const githubStats = (refresh: boolean) => invoke<GithubStats>("github_stats", { refresh });
export type GithubPreviewFile = { filename: string; status: string; additions: number; deletions: number; patch: string | null; truncated: boolean };
export const githubPullPreview = (repo: string, number: number) => invoke<GithubPreviewFile[]>("github_pull_preview", { repo, number });
export const githubConnect = () => invoke("github_connect");
export type GithubProgress = { done: number; total: number; phase: string; running: boolean };
export type BackgroundTask = { id: string; label: string; done: number; total: number };
export const backgroundTasks = () => invoke<BackgroundTask[]>("background_tasks");
export const githubProgress = () => invoke<GithubProgress>("github_progress");
export const githubAccounts = () => invoke<string[]>("github_accounts");
export const openGithub = (url: string) => invoke("open_github", { url });
export const stopSession = (id: string) => invoke("stop_session", { id });
export const markSessionIdle = (id: string) => invoke("mark_session_idle", { id });
export const forkSession = (id: string) => invoke("fork_session", { id });
export const continueSession = (id: string, agent: StartAgent, summary: string, next: string) => invoke<string>("continue_session", { id, agent, summary, next });

export type TaskStatus = "working" | "waiting" | "idle" | "error" | "stopped";
export type TaskItem = { kind: "you" | "agent" | "tool" | "note"; text: string; note?: string; input?: string; output?: string };
export type QuestionOption = { label: string; description: string };
export type Question = { question: string; header: string; multi_select: boolean; options: QuestionOption[] };
export type TaskRequest = { request_id: string; tool: string; summary: string; detail: string; destructive: boolean; outside: boolean; voice_ok: boolean; kind: "permission" | "question"; questions: Question[] };
export type Todo = { content: string; status: "pending" | "in_progress" | "completed"; active_form: string };
export type TaskWorktree = { repo: string; branch: string; path: string; base: string; base_branch: string };
export type AgentTask = {
  allow_all: boolean;
  remote: boolean;
  refs: string[];
  workflow: WorkflowView | null;
  turns: TurnUsage[];
  advice: string[];
  effort: string;
  worktree: TaskWorktree | null;
  lean: boolean;
  local: boolean;
  agent: TaskAgent;
  resumed: string | null;
  queued: { text: string; files: string[] }[];
  compacted: boolean;
  id: string;
  project: string;
  status: TaskStatus;
  session_id: string | null;
  items: TaskItem[];
  pending: TaskRequest[];
  files: string[];
  cost_usd: number | null;
  error: string;
  started: string;
  model: string;
  commands: string[];
  help: Record<string, string>;
  todos: Todo[];
  details: TaskDetails;
  context_tokens: number;
  context_pct: number | null;
  cache_until: number;
};
export type TaskDetails = {
  version: string;
  permission_mode: string;
  output_style: string;
  plugins: string[];
  mcp: { name: string; status: string }[];
  agents: string[];
  tools: number;
  skills: number;
};
export type Attachment = { name: string; data: string };
export const taskStart = (project: string, prompt: string, resume: string | null, images: Attachment[] = [], model: string | null = null, effort: string | null = null, isolate = false, lean = false, agent: TaskAgent = "claude", tools: string[] | null = null, plain = false, refs: string[] = []) => withPermissions(invoke<string>("task_start", { project, prompt, resume, images, model, effort, isolate, lean, agent, tools, plain, refs })).then((id) => { rememberSent(id, prompt, images); return id; });
/** A new chat that takes the files waiting on Home and the voice card with it. */
export const taskStartWithFiles = (project: string, prompt: string, model: string | null, agent: AgentTask["agent"], effort: string | null, tools: string[] | null = null, plain = false, refs: string[] = []) => withPermissions(invoke<string>("task_start_with_files", { project, prompt, model, agent, effort, tools, plain, refs }));
export const taskQueue = (id: string, message: string, images: Attachment[] = [], refs: string[] = []) => invoke<void>("task_queue", { id, message, images, refs }).then(() => rememberSent(id, message, images));
export const taskSteer = (id: string, message: string, images: Attachment[] = [], refs: string[] = []) => invoke<void>("task_steer", { id, message, images, refs }).then(() => rememberSent(id, message, images));
export const taskInterrupt = (id: string) => invoke<void>("task_interrupt", { id });
export const taskUnqueue = (id: string, index: number) => invoke<void>("task_unqueue", { id, index });
export const taskWorktreeAccept = (id: string) => invoke<string>("task_worktree_accept", { id });
export type SystemStats = { cpu_percent: number | null; memory_percent: number; memory_used_mb: number; memory_total_mb: number };
export type CopilotModelInfo = { id: string; name: string; vendor: string; efforts: string[] };
export const copilotModels = () => invoke<CopilotModelInfo[]>("copilot_models");
export const codexModels = () => invoke<CopilotModelInfo[]>("codex_models");
export type ClaudeModelInfo = { id: string; name: string; short: string; hint: string; section: string };
export const claudeCatalog = () => invoke<ClaudeModelInfo[]>("claude_catalog");
export const claudeModels = () => invoke<string[]>("claude_models");
export const refreshUsage = () => invoke<void>("refresh_usage");
export const agentSetup = (agent: "copilot" | "codex") => invoke<void>("agent_setup", { agent });
export const systemStats = () => invoke<SystemStats | null>("system_stats");
export const taskWorktreeDiscard = (id: string) => invoke<void>("task_worktree_discard", { id });
export const taskSetModel = (id: string, model: string) => invoke("task_set_model", { id, model });
export type ProjectFolder = { name: string; path: string };
export type Project = { name: string; path: string; source: "added" | "recent" | "found"; group: string; last: number; hidden: boolean };
export type Groups = { labels: Record<string, string>; moves: Record<string, string> };
export type Nav = { page: string; project: string; prompt: string; task: string; session: string };
export const projectGroups = () => invoke<Groups>("project_groups");
export const groupRename = (key: string, label: string) => invoke<Groups>("group_rename", { key, label });
export const groupMove = (project: string, key: string) => invoke<Groups>("group_move", { project, key });
export type MissingProject = { name: string; path: string };
export const referenceList = () => invoke<ReferenceEntry[]>("reference_list");
export const referenceRole = (key: string, role: string) => invoke<void>("reference_role", { key, role });
export const referenceAddFolder = () => invoke<string | null>("reference_add_folder");
export const referenceForget = (key: string) => invoke<void>("reference_forget", { key });
export const projectMissing = () => invoke<MissingProject[]>("project_missing");
export const workspaceProjects = (all = false) => invoke<Project[]>("workspace_projects", { all });
export const projectHide = (name: string) => invoke<void>("project_hide", { name });
export const projectShow = (name: string) => invoke<void>("project_show", { name });
export const workspaceRoots = () => invoke<string[]>("workspace_roots");
export const workspaceAddRoot = () => invoke<string | null>("workspace_add_root");
export const workspaceRemoveRoot = (path: string) => invoke("workspace_remove_root", { path });
export const takeNav = () => invoke<Nav | null>("take_nav");
export const workspaceFolders = () => invoke<ProjectFolder[]>("workspace_folders");
export const workspaceAddFolder = () => invoke<ProjectFolder | null>("workspace_add_folder");
export const workspaceClone = (repo: string) => invoke<ProjectFolder | null>("workspace_clone", { repo });
export const workspaceForgetFolder = (name: string) => invoke("workspace_forget_folder", { name });
export const taskList = async () => (await invoke<AgentTask[]>("task_list")).map((t): AgentTask => (t.local ? { ...t, agent: "local" } : t));
export const taskSend = (id: string, message: string, images: Attachment[] = [], refs: string[] = []) => invoke("task_send", { id, message, images, refs }).then(() => rememberSent(id, message, images));
export const taskAnswer = (id: string, requestId: string, answers: Record<string, string>) => invoke("task_answer", { id, requestId, answers });
export const taskAllowAll = (id: string, on = true) => invoke("task_allow_all", { id, on });
export const taskRemote = (id: string, on: boolean) => invoke<void>("task_remote", { id, on });
export const PERMISSIONS_KEY = "agentpulse.permissions";
export const allowAllByDefault = () => localStorage.getItem(PERMISSIONS_KEY) === "all";
const withPermissions = async (started: Promise<string>) => {
  const id = await started;
  if (allowAllByDefault()) await taskAllowAll(id).catch(() => {});
  return id;
};
export const voiceFollowAllowAll = () => invoke("voice_follow_allow_all");
export const taskDecide = (id: string, requestId: string, allow: boolean) => invoke("task_decide", { id, requestId, allow });
export const taskStop = (id: string) => invoke("task_stop", { id });
export const taskDismiss = (id: string) => invoke("task_dismiss", { id });
export const projectLinks = () => invoke<[string, string][]>("project_links");
export const projectLink = (a: string, b: string, on: boolean) => invoke<[string, string][]>("project_link", { a, b, on });
export const remoteSessions = () => invoke<string[]>("remote_sessions");
export const sessionToPhone = (id: string) => invoke("session_to_phone", { id });

export type VoiceModel = { id: string; label: string; installed: boolean };
export type VoiceStatus = {
  supported: boolean;
  engine: boolean;
  gpu_supported: boolean;
  gpu: boolean;
  models: VoiceModel[];
  installing: { what: string; done: number; total: number } | null;
  error: string;
  hotkey_active: boolean;
};
export type Intent =
  | { kind: "run"; project: string; prompt: string }
  | { kind: "open"; project: string }
  | { kind: "clone"; repo: string }
  | { kind: "stop"; project: string }
  | { kind: "compare"; project: string; prompt: string }
  | { kind: "confirm" }
  | { kind: "cancel" }
  | { kind: "status" }
  | { kind: "recall"; what: string; project: string | null }
  | { kind: "launch"; tool: string; project: string | null }
  | { kind: "open_app"; name: string }
  | { kind: "explore"; what: string; project: string | null; query: string }
  | { kind: "unknown"; text: string };
export type VoiceView = {
  phase: "idle" | "listening" | "working" | "ready" | "done" | "failed";
  transcript: string;
  intent: Intent | null;
  confirm: boolean;
  choices: string[];
  outcome: string;
  busy: string;
  error: string;
  fix: string;
  toggle: boolean;
  level: number;
  took_ms: number | null;
  seq: number;
  quiet: boolean;
  dictate: boolean;
  dictation_target: string | null;
  suggest: string;
  partial: string;
  hold: boolean;
  note: string;
  picks: { id: string; label: string; detail: string }[];
  question: string;
};
export const voicePick = (id: string) => invoke("voice_pick", { id });
export const voiceContext = (project: string | null, local: boolean) => invoke("voice_context", { project, local });
export const voiceDictation = (target: string | null) => invoke("voice_dictation", { target });
export const voiceStatus = () => invoke<VoiceStatus>("voice_status");
export const voiceInstall = (model: string) => invoke("voice_install", { model });
export const voiceRemove = () => invoke("voice_remove");
export const voiceState = () => invoke<VoiceView>("voice_state");
export type Pic = { name: string; kind: "image" | "screen" | "file" };
export type PicPreview = { name: string; kind: string; size: number; image: string | null; text: string | null };
export type VoiceSession = { project: string; minutes: number };
export const voicePicPreview = (index: number) => invoke<PicPreview | null>("voice_pic_preview", { index });
export const voiceCompose = (on: boolean) => invoke("voice_compose", { on });
export const voiceSticky = (on: boolean) => invoke("voice_sticky", { on });
export const voiceSession = () => invoke<VoiceSession | null>("voice_session");
export const voiceNewSession = () => invoke("voice_new_session");
export const voiceChat = (project: string | null) => invoke("voice_chat", { project });
export const voiceChatExtra = (names: string[]) => invoke("voice_chat_extra", { names });
export const voiceFocusable = (on: boolean) => invoke("voice_focusable", { on });
export const voiceDraft = () => invoke<string>("voice_draft");
export const voiceSetDraft = (text: string) => invoke("voice_set_draft", { text });
export const voiceSurface = (on: boolean) => invoke("voice_surface", { on });
export const voiceKeep = (open: boolean) => invoke("voice_keep", { open });
export const voicePics = () => invoke<Pic[]>("voice_pics");
export const voiceAttach = (images: { name: string; data: string }[]) => invoke<Pic[]>("voice_attach", { images });
export const voiceAttachClipboard = () => invoke<Pic[]>("voice_attach_clipboard");
export const voiceAttachFile = () => invoke<Pic[]>("voice_attach_file");
export const voiceAttachScreen = (whole: boolean) => invoke<Pic[]>("voice_attach_screen", { whole });
export const voiceDetach = (index: number) => invoke<Pic[]>("voice_detach", { index });
export const voiceHold = (down: boolean) => invoke("voice_hold", { down });
export const voiceClear = () => invoke("voice_clear");
export type FollowAsk = { request_id: string; summary: string; detail: string; destructive: boolean; voice_ok: boolean; question: boolean };
export type Follow = { task: string; project: string; state: "working" | "waiting" | "done" | "error"; line: string; asks: FollowAsk[]; reply: string };
export const voiceFollow = () => invoke<Follow | null>("voice_follow");
export const voiceFollowOpen = () => invoke("voice_follow_open");
export const voiceFollowDecide = (requestId: string, allow: boolean) => invoke("voice_follow_decide", { requestId, allow });
export const voiceFollowClear = () => invoke("voice_follow_clear");
export const openMicrophoneSettings = () => invoke("open_microphone_settings");
export type FileEntry = { name: string; dir: boolean; size: number };
export type FileView = { path: string; text: string; truncated: boolean; binary: boolean; media: string | null; size: number };
export const projectTree = (project: string, path: string) => invoke<FileEntry[]>("project_tree", { project, path });
export type FileHit = { path: string; dir: boolean };
export const projectFind = (project: string, query: string) => invoke<FileHit[]>("project_find", { project, query });
export const projectPreview = (project: string, path: string) => invoke<number>("project_preview", { project, path });
export const projectReveal = (project: string, path: string) => invoke<void>("project_reveal", { project, path });
export const projectFile = (project: string, path: string) => invoke<FileView>("project_file", { project, path });
export const projectBranch = (project: string) => invoke<string | null>("project_branch", { project });
export const chatProjects = (id: string) => invoke<ChatProject[]>("chat_projects", { id });
export const taskChanges = (id: string) => invoke<Changes>("task_changes", { id });
export const ttsVoices = () => invoke<string[]>("tts_voices");
export const ttsTest = (speak: SpeakSettings) => invoke("tts_test", { speak });
export const ttsStop = () => invoke("tts_stop");
export const taskReadAloud = (id: string) => invoke("task_read_aloud", { id });
export const voicePause = () => invoke("voice_pause");
export const voiceSubmitText = (text: string) => invoke("voice_submit_text", { text });
export const voiceConfirm = (project: string | null) => invoke("voice_confirm", { project });
export const voiceOverlayHeight = (height: number) => invoke("voice_overlay_height", { height });

export type Plugin = { id: string; name: string; marketplace: string; version: string; description: string; enabled: boolean; skills: number; commands: number; agents: number; hooks: boolean; mcp: boolean };
export type AgentCli = { id: "claude" | "codex" | "copilot"; label: string; installed: boolean; problem: string; install_url: string };
export const claudePlugins = () => invoke<Plugin[]>("claude_plugins");
export const agentClis = () => invoke<AgentCli[]>("agent_clis");
export type AvailablePlugin = { id: string; name: string; marketplace: string; description: string; category: string; installed: boolean };
export const pluginsAvailable = () => invoke<AvailablePlugin[]>("plugins_available");
export const pluginSetEnabled = (id: string, on: boolean) => invoke<string>("plugin_set_enabled", { id, on });
export const pluginInstall = (id: string) => invoke<string>("plugin_install", { id });

export type CodeChange = { path: string; status: string };
export type CodeGit = { repo: boolean; branch: string; changes: CodeChange[]; upstream: string; remote: boolean; ahead: number; behind: number; author: string; github: string; branches: string[]; local: string[]; base: string; fork: string; commits: string[] };
export type CodeCommit = { hash: string; short: string; author: string; at: number; subject: string; merge: boolean };
export type CodeBlob = { text: string; binary: boolean };
export type CodeSearch = { hits: { path: string; line: number; text: string }[]; capped: boolean };
export const codeGit = (project: string) => invoke<CodeGit>("code_git", { project });
export const gitCommit = (project: string, message: string) => invoke<string>("git_commit", { project, message });
export const gitSync = (project: string, action: "fetch" | "pull" | "push") => invoke<string>("git_sync", { project, action });
export const gitBranch = (project: string, name: string, create: boolean) => invoke<string>("git_branch", { project, name, create });
export const gitPr = (project: string, base: string, title: string, body: string) => invoke<{ url: string; account: string }>("git_pr", { project, base, title, body });
export const codeLog = (project: string, path: string | null, branch: string | null, skip: number) => invoke<CodeCommit[]>("code_log", { project, path, branch, skip });
export const gitPick = (project: string, hashes: string[]) => invoke<string>("git_pick", { project, hashes });
export const codeCommit = (project: string, hash: string) => invoke<CodeChange[]>("code_commit", { project, hash });
export const codeBlob = (project: string, rev: string, path: string) => invoke<CodeBlob | null>("code_blob", { project, rev, path });
export const codeSearch = (project: string, query: string) => invoke<CodeSearch>("code_search", { project, query });
