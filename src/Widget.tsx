import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { focusSession, showSession, lastReply, markAllChecked, openDashboard, setSound, toggleWidget, useDashboard, type PlanLimit, type Provider, type Session } from "./api";
import { creditAmount, credits, creditsHint, creditValue, duration, money, since } from "./format";
import { BellIcon, BellOffIcon, ChevronIcon, CloseIcon, ExternalIcon, GraphIcon, ListIcon, MessageIcon, SlidersIcon, SpinIcon, EditorIcon } from "./components/Icons";
import { Graph } from "./components/Graph";
import { AgentList, providerName } from "./components/Agents";
import { ApprovalCard } from "./components/ApprovalCard";
import { Logo } from "./components/Logo";
import { gigabytes, useMachine } from "./features/machine";
import { ClosedChip, MuteControl } from "./components/SessionCard";
import { LimitNotice } from "./components/LimitNotice";
import "./carbon-float.css";
import { AgentIcon } from "./components/Agents";

function shortWindow(window: string) {
  if (/5.?hour/i.test(window)) return "5h";
  if (/week/i.test(window)) return "wk";
  if (/month/i.test(window)) return "mo";
  return window;
}

const COMPACT_KEY = "agentpulse.widgetCompact";
const WIDENED_KEY = "agentpulse.widgetWidened";
const GRAPH_KEY = "agentpulse.widgetGraph";
const SHRINK_KEY = "agentpulse.widgetAutoShrink";
const FADE_KEY = "agentpulse.widgetFade";
const SHOW_LIMITS_KEY = "agentpulse.widgetShowLimits";
const DISMISSED_KEY = "agentpulse.widgetDismissed";
const DEFAULT_WIDTH = 620; // same as the widget's width in tauri.conf.json

function when(s: Session, now: number) {
  const t = s.state_since ?? s.last_active;
  if (s.state === "working") return s.state_since ? `running ${since(t, now)}` : "working";
  if (s.state === "needs_you") return `waiting ${since(t, now)}`;
  return `done ${since(t, now)} ago`;
}

/** Where the session runs: the quickest way to tell two similar ones apart. */
function where(s: Session) {
  if (s.entrypoint === "visual-studio") return "Visual Studio";
  return s.entrypoint.includes("vscode") ? "VS Code" : "terminal";
}

function opener(s: Session) {
  if (s.entrypoint === "visual-studio") return "Visual Studio";
  return s.entrypoint === "cli" && s.provider === "claude" ? "Terminal" : "VS Code";
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** localStorage can be unavailable; preferences then just don't persist. */
function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* preference just won't persist */
  }
}

const FOLDED_KEY = "agentpulse.widgetFoldedProjects";
const RANK: Record<Session["state"], number> = { needs_you: 0, working: 1, done: 2, idle: 3 };
const NO_PROJECT = "unknown project";

type Group = { project: string; sessions: Session[]; counts: string; cost: number };

function groupByProject(sessions: Session[], unchecked: Set<string>): Group[] {
  const order = (a: Session, b: Session) =>
    RANK[a.state] - RANK[b.state] || Number(unchecked.has(b.id)) - Number(unchecked.has(a.id)) || b.last_active.localeCompare(a.last_active);
  const rank = (g: Group) => RANK[g.sessions[0].state];
  const byProject = new Map<string, Session[]>();
  for (const s of sessions.filter((x) => x.state !== "idle")) byProject.set(s.project || NO_PROJECT, [...(byProject.get(s.project || NO_PROJECT) ?? []), s]);
  return [...byProject].map(([project, list]) => {
    const sorted = list.sort(order);
    const n = (st: Session["state"]) => sorted.filter((s) => s.state === st).length;
    const counts = [n("needs_you") && `${n("needs_you")} need you`, n("working") && `${n("working")} working`, n("done") && `${n("done")} done`].filter(Boolean).join(" · ");
    return { project, sessions: sorted, counts, cost: sorted.reduce((sum, s) => sum + (s.provider === "copilot" ? 0 : s.cost), 0) };
  }).sort((a, b) => rank(a) - rank(b) || b.sessions[0].last_active.localeCompare(a.sessions[0].last_active));
}

/** Always-on-top companion: what needs you, what's running per agent (sub-agents too), today's spend. */
function MiniMeter({ label, value }: { label: string; value: number | null }) {
  const level = value == null ? "" : value >= 90 ? "w-meter-high" : value >= 75 ? "w-meter-warn" : "";
  return (
    <span className={`w-meter ${level}`}>
      {label}
      <span className="w-meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}><i style={{ width: `${value ?? 0}%` }} /></span>
      <b>{value == null ? "…" : `${value}%`}</b>
    </span>
  );
}

function timeLeft(l: PlanLimit, now: number) {
  if (shortWindow(l.window) === "mo" || /month/i.test(l.window)) return "this month";
  const ms = l.resets_at ? Date.parse(l.resets_at) - now : 0;
  return ms > 0 ? `${duration(ms)} left` : "";
}

function Usage({ limits, labels, now }: { limits: PlanLimit[]; labels: Partial<Record<Provider, string>>; now: number }) {
  const [active, setActive] = useState<PlanLimit | null>(null);
  if (limits.length === 0) return null;
  const percent = (l: PlanLimit) => `${l.estimate ? "~" : ""}${Math.round(l.used_percent)}%`;
  const level = (l: PlanLimit) => (l.used_percent >= 90 ? "high" : l.used_percent >= 70 ? "mid" : "ok");
  const full = (p: Provider) => labels[p] ?? providerName(p);
  return (
    <div className="wu" aria-label="Plan usage" onMouseLeave={() => setActive(null)}>
      {[...limits].sort((a, b) => a.provider.localeCompare(b.provider)).map((l) => {
        const width = `${Math.max(0, Math.min(100, l.used_percent))}%`;
        const window = shortWindow(l.window);
        return (
          <div key={`${l.provider}${l.window}`} className="wu-line">
            <button
              type="button"
              className={`wu-row wu-${level(l)}`}
              aria-label={`${full(l.provider)} ${l.window}: ${percent(l)} used${l.estimate ? ", estimate" : ""}`}
              onMouseEnter={() => setActive(l)}
              onFocus={() => setActive(l)}
              onBlur={() => setActive(null)}
            >
              <span className="wu-name"><AgentIcon provider={l.provider} size={11} />{providerName(l.provider)}{window === "5h" ? " 5h" : window === "wk" ? " week" : ""}</span>
              <span className="wu-bar"><i style={{ width }} /></span>
              <b>{percent(l)}</b>
              <span className="wu-left">{timeLeft(l, now)}</span>
            </button>
            {active === l && (
              <div className="wu-pop" role="status">
                <div className="wu-pop-head">
                  <span className="wu-pop-title">{full(l.provider)} · {l.window}</span>
                  <b>{percent(l)} used</b>
                </div>
                <div className="wu-pop-rows">
                  {l.resets_at && <span>Resets in {duration(Date.parse(l.resets_at) - now)} · {new Date(l.resets_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>}
                  {l.estimate && <span>Estimate: worked out from the logs on this computer, not reported by the provider.</span>}
                  {l.detail && <span>{l.detail}</span>}
                  {l.as_of && <span>Updated {since(l.as_of, now)} ago</span>}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function Widget() {
  const [fast, setFast] = useState(false);
  const { data, reload } = useDashboard(fast ? 1500 : 3000);
  const machine = useMachine();
  const [compact, setCompact] = useState(() => load(COMPACT_KEY, false));
  const [graph, setGraph] = useState(() => load(GRAPH_KEY, false));
  const [folded, setFolded] = useState<string[]>(() => load(FOLDED_KEY, []));
  const [showLimits, setShowLimits] = useState(() => load(SHOW_LIMITS_KEY, true));
  const [failed, setFailed] = useState<{ id: string; error: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pending = data?.approvals.length ?? 0;
  useEffect(() => setFast(pending > 0), [pending]); // approvals count down: poll faster

  // Dismissed rows stay hidden until the session does something new (its last activity moves).
  const [dismissed, setDismissed] = useState<Record<string, string>>(() => load(DISMISSED_KEY, {}));
  const isHidden = (s: Session) => s.state !== "needs_you" && dismissed[s.id] === s.last_active;
  const sessions = (data?.sessions ?? []).filter((s) => !isHidden(s));
  const hidden = (data?.sessions.length ?? 0) - sessions.length;
  const hiddenIds = new Set((data?.sessions ?? []).filter(isHidden).map((s) => s.id));
  const needs = data ? Math.max(data.needs_you, pending) : 0;
  const unchecked = new Set((data?.unchecked ?? []).filter((id) => !hiddenIds.has(id)));
  const quiet = !!data && needs + data.working + data.agents_running + unchecked.size === 0;

  const [autoShrink, setAutoShrink] = useState(() => load(SHRINK_KEY, false));
  const [fade, setFade] = useState(() => load(FADE_KEY, false));
  const [options, setOptions] = useState(false);
  // Opened by hand while auto-shrunk; forgotten once something happens.
  const [peek, setPeek] = useState(false);
  useEffect(() => { if (!quiet) setPeek(false); }, [quiet]);
  const autoShrunk = autoShrink && quiet && !compact;
  const shrunk = compact || (autoShrunk && !peek);

  // The window follows its content's height until the user drags it taller or shorter; that height
  // lasts until the app restarts, so Auto height is always the default (it also applies while
  // collapsed or while an approval must be fully visible). Width is the user's and is remembered.
  const [height, setHeight] = useState<number | null>(null);
  const manual = height !== null && !shrunk && pending === 0;
  const wanted = useRef(height);
  wanted.current = height;
  const ours = useRef({ at: Date.now(), height: window.innerHeight }); // our own latest resize
  const resize = (h: number) => {
    ours.current = { at: Date.now(), height: h };
    getCurrentWindow().setSize(new LogicalSize(window.innerWidth, h)).catch(() => {});
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (manual) {
      el.style.maxHeight = "none";
      const h = wanted.current!;
      if (Math.abs(window.innerHeight - h) > 2) resize(h); // coming back from collapsed or an approval
      return;
    }
    el.style.maxHeight = `${window.screen.availHeight - 40}px`;
    let last = 0;
    const ro = new ResizeObserver(() => {
      const h = Math.ceil(el.getBoundingClientRect().height) + 16; // room for the shadow
      if (h !== last) {
        last = h;
        resize(h);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [manual]);
  useEffect(() => {
    const onResize = () => {
      const h = window.innerHeight;
      // Events right after our own resize, or at the height we asked for, aren't the user's.
      if (shrunk || pending > 0 || Date.now() - ours.current.at < 600 || Math.abs(h - ours.current.height) <= 2) return;
      setHeight(h);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [shrunk, pending]);

  // Older versions left a saved 340px window behind: widen it once, then the user's width wins.
  useEffect(() => {
    if (load(WIDENED_KEY, false)) return;
    store(WIDENED_KEY, true);
    ours.current = { at: Date.now(), height: window.innerHeight };
    getCurrentWindow().setSize(new LogicalSize(DEFAULT_WIDTH, window.innerHeight)).catch(() => {});
  }, []);

  const body = useRef<HTMLDivElement>(null);
  const content = useRef(0);
  useLayoutEffect(() => {
    const b = body.current;
    if (!b) return;
    const total = [...b.children].reduce((sum, c) => sum + (c as HTMLElement).offsetHeight, 0);
    const grew = total > content.current && content.current > 0;
    content.current = total;
    const over = b.scrollHeight - b.clientHeight;
    if (!manual || !grew || over <= 0) return; // only on new content, so dragging it shorter sticks
    const h = Math.min(window.innerHeight + over, window.screen.availHeight - 40);
    setHeight(h);
    resize(h);
  });

  const toggleCompact = () => {
    setCompact(!compact);
    store(COMPACT_KEY, !compact);
  };
  const toggleGraph = () => {
    setGraph(!graph);
    store(GRAPH_KEY, !graph);
    if (compact) toggleCompact();
    setPeek(true);
  };
  const dismiss = (s: Session) => {
    // Forget sessions that have left the board.
    const known = new Set(data?.sessions.map((x) => x.id));
    const next = { ...Object.fromEntries(Object.entries(dismissed).filter(([id]) => known.has(id))), [s.id]: s.last_active };
    setDismissed(next);
    store(DISMISSED_KEY, next);
  };
  const showHidden = () => {
    setDismissed({});
    store(DISMISSED_KEY, {});
  };
  const rowAction = (id: string, f: () => Promise<unknown>) => {
    setFailed(null);
    f().then(reload).catch((e) => setFailed({ id, error: String(e) }));
  };
  const toggleGroup = (p: string) => {
    const next = folded.includes(p) ? folded.filter((x) => x !== p) : [...folded, p];
    setFolded(next);
    store(FOLDED_KEY, next);
  };
  const reveal = (id: string, open = showSession) => {
    setFailed(null);
    open(id).then(reload).catch((e) => setFailed({ id, error: String(e) }));
  };
  // "Last output": fetched only when asked for, one row at a time, shown as plain text.
  const [peeked, setPeeked] = useState<{ id: string; text: string | null } | null>(null);
  const peekReply = (id: string) => {
    if (peeked?.id === id) return setPeeked(null);
    setPeeked({ id, text: null });
    lastReply(id)
      .then((text) => setPeeked((p) => (p?.id === id ? { id, text: text || "No reply from the agent yet." } : p)))
      .catch((e) => setPeeked((p) => (p?.id === id ? { id, text: String(e) } : p)));
  };
  // A folded project opens by itself when one of its sessions needs you or just finished.
  const alerting = useRef<Set<string> | null>(null);
  const [flash, setFlash] = useState<string[]>([]);
  useEffect(() => {
    if (!data) return;
    const now = new Set(sessions.filter((s) => s.state === "needs_you" || unchecked.has(s.id)).map((s) => s.id));
    const before = alerting.current;
    alerting.current = now; // the first load only records, so a restart doesn't reshuffle the list
    if (!before) return;
    const fresh = new Set(sessions.filter((s) => now.has(s.id) && !before.has(s.id)).map((s) => s.project || NO_PROJECT));
    const opened = folded.filter((p) => fresh.has(p));
    if (opened.length === 0) return;
    const next = folded.filter((p) => !opened.includes(p));
    setFolded(next);
    store(FOLDED_KEY, next);
    setFlash((f) => [...f, ...opened]);
    setTimeout(() => setFlash((f) => f.filter((p) => !opened.includes(p))), 2600);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const clearNew = () => markAllChecked().then(reload).catch(() => {});
  const flipSound = () => data && setSound(!data.sound_enabled).then(reload).catch(() => {});

  const now = Date.now();
  const groups = data ? groupByProject(sessions, unchecked) : [];
  const labels = Object.fromEntries((data?.sources ?? []).map((x) => [x.provider, x.label]));
  // Same title in the same project: show the start time so they can be told apart.
  const seen = new Set<string>();
  const twins = new Set<string>();
  for (const s of data?.sessions ?? []) {
    const key = `${s.project}\n${s.title}`;
    (seen.has(key) ? twins : seen).add(key);
  }

  const soon = data?.limits.find((l) => l.resets_at && Date.parse(l.resets_at) > now && shortWindow(l.window) === "5h");

  return (
    <div className={`widget ${manual ? "widget-manual" : ""} ${fade && needs === 0 ? "widget-fade" : ""}`} ref={ref}>
      <header className="w-head" data-tauri-drag-region>
        <span className="w-logo" data-tauri-drag-region><Logo size={20} /></span>
        <span className="w-summary" data-tauri-drag-region aria-live="polite">
          {!data ? <span className="w-loading-pill"><SpinIcon size={12} /> Loading</span> : quiet ? <span className="w-quiet" data-tauri-drag-region>All quiet</span> : (
            <>
              {needs > 0 && <span className="w-pill w-pill-needs">{needs} need{needs === 1 ? "s" : ""} you</span>}
              {unchecked.size > 0 && (
                <button className="w-pill w-pill-new" onClick={clearNew} title="Finished, not checked yet. Click to mark all as checked.">
                  {unchecked.size} new
                </button>
              )}
              {data.working > 0 && <span className="w-pill w-pill-working">{data.working} working</span>}
              {data.agents_running > 0 && <span className="w-pill w-pill-agents">{data.agents_running} agent{data.agents_running === 1 ? "" : "s"}</span>}
            </>
          )}
        </span>
        {machine && (
          <span className="w-machine" title={`This computer: ${machine.cpu_percent ?? "measuring"}% of the processor, ${gigabytes(machine.memory_used_mb)} of ${gigabytes(machine.memory_total_mb)} memory`}>
            <MiniMeter label="CPU" value={machine.cpu_percent} />
            <MiniMeter label="RAM" value={machine.memory_percent} />
          </span>
        )}
        <button className="w-btn" aria-label={graph ? "Show the list" : "Show the graph"} title={graph ? "Show the list" : "Show the graph"} onClick={toggleGraph}>
          {graph ? <ListIcon size={14} /> : <GraphIcon size={14} />}
        </button>
        <button className="w-btn" aria-label={shrunk ? "Show sessions" : "Hide sessions"} title={shrunk ? "Show sessions" : "Hide sessions"} onClick={() => (autoShrunk ? setPeek(!peek) : toggleCompact())}>
          <ChevronIcon up={!shrunk} />
        </button>
        <button className="w-btn" aria-label="Open dashboard" title="Open dashboard" onClick={() => openDashboard()}>
          <ExternalIcon />
        </button>
        <button className="w-btn" aria-label="Hide widget" title="Hide widget" onClick={() => toggleWidget()}>
          <CloseIcon />
        </button>
      </header>

      {!shrunk && data && showLimits && <Usage limits={data.limits} labels={labels} now={now} />}

      {/* Approvals are urgent: shown even when collapsed. */}
      {data?.approvals.map((a) => <ApprovalCard key={a.request_id} a={a} compact />)}

      {!shrunk && !data && (
        <div className="w-body w-loading" role="status" aria-live="polite">
          <p className="w-load-text"><span className="w-load-dot" aria-hidden="true" />Reading your agent history…</p>
          {[0, 1, 2].map((i) => <span key={i} className="sk w-sk-row" style={{ animationDelay: `${i * 0.15}s` }} />)}
        </div>
      )}

      {!shrunk && data && graph && (
        <div className="w-graph">
          {failed && <p className="w-err" role="alert">{failed.error}</p>}
          <Graph sessions={groups.flatMap((g) => g.sessions)} onSession={reveal} />
        </div>
      )}

      {!shrunk && data && !graph && (
        <div className="w-body" ref={body}>
          {groups.length === 0 ? (
            <p className="w-empty">No active sessions in the last 8 hours.</p>
          ) : (
            groups.map((g) => {
              const open = !folded.includes(g.project);
              const fresh = g.sessions.filter((s) => unchecked.has(s.id)).length;
              return (
                <section key={g.project} className={`wv-group ${flash.includes(g.project) ? "wv-flash" : ""}`} aria-label={g.project}>
                  <button className="wv-ghead" aria-expanded={open} onClick={() => toggleGroup(g.project)}>
                    <ChevronIcon size={12} up={open} />
                    <span className="wv-gname">{g.project}</span>
                    <span className="wv-gcounts">{g.counts}</span>
                    {!open && fresh > 0 && <span className="wv-flag wv-flag-new">{fresh} new</span>}
                    {g.cost > 0 && <span className="wv-gtoday" title="Spent in these sessions">{money(g.cost)}</span>}
                  </button>
                  {open && (
                    <ul className="wv-list">
                      {g.sessions.map((s) => (
                        <li key={s.id} className={`wv-item wv-${s.state} ${unchecked.has(s.id) ? "wv-new" : ""}`}>
                          <button className="wv-row" onClick={() => reveal(s.id)} title={`${s.title} · open this chat in Jharoka`}>
                            <span className={`wv-state wv-state-${s.state}`} aria-hidden="true" />
                            <span className="wv-line">
                              {s.state === "needs_you" && <span className="wv-flag wv-flag-needs">{s.limit ? "limit" : "needs you"}</span>}
                              {unchecked.has(s.id) && <span className="sr-only">New: </span>}
                              <span className="wv-title">{s.title}</span>
                            </span>
                            <span className="wv-end">
                              {s.provider === "copilot" ? (
                                <>
                                  <span className="wv-cost wv-credits" title={creditsHint(s.ai_credits)} aria-label={credits(s.ai_credits)}>{s.ai_credits ? `${creditAmount(s.ai_credits)} cr` : "— cr"}</span>
                                  <span className="wv-credit-value" title={creditsHint(s.ai_credits)} aria-label={s.ai_credits ? `${creditValue(s.ai_credits)} credit value, not necessarily an additional charge${s.ai_credits.partial ? ", partial" : ""}` : "Credit dollar value unavailable"}>{s.ai_credits ? `${creditValue(s.ai_credits)}${s.ai_credits.partial ? " partial" : ""}` : "— USD"}</span>
                                </>
                              ) : <span className="wv-cost">{money(s.cost)}</span>}
                            </span>
                            <span className="wv-sub">
                              <span className="wv-meta wv-project" title={`Agent: ${labels[s.provider] ?? providerName(s.provider)}`} aria-label={`Agent: ${labels[s.provider] ?? providerName(s.provider)}`}><AgentIcon provider={s.provider} size={11} /><span>{labels[s.provider] ?? providerName(s.provider)}</span></span>
                              <span className="wv-secondary">
                                {s.model && <span className="wv-meta" title={`Model: ${s.model}`} aria-label={`Model: ${s.model}`}><span>{s.model.replace(/^claude-/, "")}</span></span>}
                                <span className="wv-meta" title={`Environment: ${where(s)}`} aria-label={`Environment: ${where(s)}`}><EditorIcon name={where(s)} size={12} /><span>{where(s)}</span></span>
                                {s.provider === "copilot" && <span className="wv-meta" aria-label={`${s.requests} requests`}><span>{s.requests} req</span></span>}
                                {s.muted && <span className="wv-meta"><span>muted</span></span>}
                                {twins.has(`${s.project}
${s.title}`) && <span className="wv-meta"><span>started {CLOCK.format(new Date(s.started))}</span></span>}
                              </span>
                              <span className="wv-trail">
                                {s.closed && <ClosedChip closed={s.closed} />}
                                {s.context_pct != null && s.context_pct >= 50 && <span className={`wv-ctx ${s.context_pct >= 90 ? "wv-ctx-high" : s.context_pct >= 70 ? "wv-ctx-mid" : ""}`} title={`Context about ${s.context_pct}% full. Past ~70% an agent gets slower and forgets more: consider starting fresh from a summary.`}>ctx {s.context_pct}%</span>}
                                {(s.state === "done" || s.state_since) && <span className={`wv-meta wv-when wv-when-${s.state}`}><span>{when(s, now)}</span></span>}
                              </span>
                            </span>
                            {s.state === "needs_you" && s.message && !s.limit && <span className="w-msg">{s.message}</span>}
                          </button>
                          <div className="w-actions">
                            {s.entrypoint !== "sdk-cli" && (
                              <button className="w-btn w-open" aria-label={`Open ${s.title} in ${opener(s)}`} title={`Open in ${opener(s)}`} onClick={() => reveal(s.id, focusSession)}><EditorIcon name={opener(s)} size={13} />{opener(s)}</button>
                            )}
                            <button className="w-btn" aria-label={`Last output of ${s.title}`} aria-expanded={peeked?.id === s.id} title="Show the agent's last output" onClick={() => peekReply(s.id)}>
                              <MessageIcon size={13} />
                            </button>
                            <MuteControl compact s={s} run={async (f) => rowAction(s.id, f)} />
                            {s.state === "done" && (
                              <button className="w-btn" aria-label={`Dismiss ${s.title}`} title="Dismiss until it does something new" onClick={() => dismiss(s)}>
                                <CloseIcon size={12} />
                              </button>
                            )}
                          </div>
                          <LimitNotice s={s} compact onDone={reload} />
                          {failed?.id === s.id && <p className="w-err" role="alert">{failed.error}</p>}
                          {peeked?.id === s.id && (
                            <div className="w-peek" role="region" aria-label="Last output" aria-live="polite">
                              {peeked.text === null ? <span className="w-peek-load"><SpinIcon size={12} /> Reading…</span> : <pre>{peeked.text}</pre>}
                            </div>
                          )}
                          <AgentList agents={s.agents} total={s.agents_total} now={now} compact />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })
          )}
          {hidden > 0 && <button className="w-more" onClick={showHidden}>{hidden} dismissed · show</button>}
        </div>
      )}

      {options && (
        <div className="w-options">
          <label><input type="checkbox" checked={showLimits} onChange={(e) => { setShowLimits(e.target.checked); store(SHOW_LIMITS_KEY, e.target.checked); }} /> Show plan usage</label>
          <label><input type="checkbox" checked={autoShrink} onChange={(e) => { setAutoShrink(e.target.checked); setPeek(false); store(SHRINK_KEY, e.target.checked); }} /> Shrink when all is quiet</label>
          <label><input type="checkbox" checked={fade} onChange={(e) => { setFade(e.target.checked); store(FADE_KEY, e.target.checked); }} /> Fade until the mouse is over it</label>
        </div>
      )}

      <footer className="w-foot" data-tauri-drag-region>
        <span className="w-total" data-tauri-drag-region>{data ? money(data.today_cost) : "…"}</span>
        <span className="w-muted" data-tauri-drag-region>
          today{data && data.burn_rate_per_hour > 0 ? ` · ${money(data.burn_rate_per_hour)}/h` : ""}
        </span>
        {soon && <span className="w-reset" data-tauri-drag-region>{providerName(soon.provider)} resets in {duration(Date.parse(soon.resets_at!) - now)}</span>}
        {manual && (
          <button className="w-btn w-fit" title="Fit height to content again" onClick={() => setHeight(null)}>
            Auto height
          </button>
        )}
        {data && (
          <button
            className={`w-btn w-bell ${data.sound_enabled ? "" : "w-bell-off"}`}
            aria-label={data.sound_enabled ? "Mute alert sounds" : "Turn alert sounds on"}
            aria-pressed={!data.sound_enabled}
            title={data.sound_enabled ? "Alert sounds on (click to mute)" : "Alert sounds muted (click to turn on)"}
            onClick={flipSound}
          >
            {data.sound_enabled ? <BellIcon /> : <BellOffIcon />}
          </button>
        )}
        <button className="w-btn" aria-label="Widget options" aria-expanded={options} title="Widget options" onClick={() => setOptions(!options)}>
          <SlidersIcon size={14} />
        </button>
      </footer>
    </div>
  );
}
