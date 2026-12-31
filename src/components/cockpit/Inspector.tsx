import { contextLevel } from "../../features/contextLevel";
import { useEffect, useMemo, useRef, useState } from "react";
import { claudePlugins, sessionDiff, taskChanges, type Plugin, type AgentTask, type Changes, type SessionRow } from "../../api";
import { modelName } from "../../features/models";
import { ModelSelect } from "./ModelSelect";
import { splitPatch, summarize, type ProjectSummary } from "../../features/changes";
import { ProjectGroups } from "../ProjectChanges";
import { CheckIcon, CloseIcon, GaugeIcon, InfoIcon, ListIcon, MessageIcon, PlugIcon, PrIcon } from "../Icons";
import { duration, money, tokens } from "../../format";
import { clock } from "../../features/projects";

type Tab = "chats" | "changes" | "session" | "plan" | "plugins" | "cost";
export function useChanges(task: AgentTask | null, row: { id: string } | null) {
  const [changes, setChanges] = useState<Changes | null>(null);
  const [error, setError] = useState("");
  const id = task?.id ?? row?.id ?? "";
  const asked = useRef("");
  asked.current = id;
  const load = () => {
    if (!id) return;
    setError("");
    (task ? taskChanges(task.id) : sessionDiff(id)).then((c) => asked.current === id && setChanges(c)).catch((e) => asked.current === id && setError(String(e)));
  };
  useEffect(() => { setChanges(null); setError(""); }, [id]);
  useEffect(load, [id, task?.status, task?.files.length]);
  const files = useMemo(() => splitPatch(changes?.patch ?? ""), [changes]);
  return { id, changes, error, files, load };
}

function ChangesTab({ data, project, isolated, projects, onReload }: { data: ReturnType<typeof useChanges>; project: string; isolated: boolean; projects: ProjectSummary[]; onReload: () => void }) {
  const { id, changes, error, load } = data;
  if (!id) return <p className="ck-insp-empty sh-s sh-t3">Pick a task or conversation to see what it changed.</p>;
  if (error.includes("isn't a git repository") && projects.length < 2) return <p className="ck-insp-empty sh-s sh-t3">Changes are tracked with Git, and this folder isn't a Git repository.</p>;
  if (error && projects.length < 2) return <p className="sh-error" role="alert">{error}</p>;
  if (!changes && projects.length === 0) return <p className="ck-insp-empty sh-s sh-t3">Reading changes…</p>;
  const list = projects.length > 0 ? projects : summarize([{ name: project, role: "", own: true, open: !isolated && !!project, mine: [], changes }]);
  return <ProjectGroups list={list} onRefresh={() => { load(); onReload(); }} />;
}

function PlanTab({ task }: { task: AgentTask | null }) {
  if (!task) return <p className="ck-insp-empty sh-s sh-t3">Plans show up for tasks started here.</p>;
  if (task.todos.length === 0) return <p className="ck-insp-empty sh-s sh-t3">Claude hasn't written a plan for this task.</p>;
  const done = task.todos.filter((t) => t.status === "completed").length;
  return (
    <div className="ck-plan">
      <div className="sh-s sh-t3">{done} of {task.todos.length} done</div>
      <ol>
        {task.todos.map((t, i) => (
          <li key={i} className={`ck-todo ck-todo-${t.status}`}>
            <span className="ck-todo-mark" aria-hidden="true">{t.status === "completed" ? <CheckIcon size={12} /> : null}</span>
            <span><span className="sr-only">{t.status === "completed" ? "Done: " : t.status === "in_progress" ? "Now: " : "To do: "}</span>{t.status === "in_progress" && t.active_form ? t.active_form : t.content}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="ck-sess-row"><dt>{label}</dt><dd>{children}</dd></div>;
}

function List({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <span className="sh-t3">{empty}</span>;
  return <ul className="ck-sess-list">{items.map((i) => <li key={i} title={i}>{i}</li>)}</ul>;
}

function SessionTab({ task, row, picked, canSwitchNow, onPickModel }: { task: AgentTask | null; row: SessionRow | null; picked: string; canSwitchNow: boolean; onPickModel: (id: string) => void }) {
  if (!task && !row) return <p className="ck-insp-empty sh-s sh-t3">Pick a task or conversation to see its session details.</p>;
  const model = task?.model ?? row?.model ?? "";
  const pct = task?.context_pct ?? null;
  const d = task?.details;
  return (
    <div className="ck-session">
      <dl className="ck-sess">
        <Row label="Model">
          <span className="ck-sess-pick">
            <ModelSelect model={model} picked={picked} up={false} onPick={onPickModel} />
            <span className="sh-s sh-t3">{modelName(model)}. {canSwitchNow ? "A change applies from your next message." : "A change is used when you continue this conversation."}</span>
          </span>
        </Row>
        <Row label="Context window">
          {pct != null ? (
            <span className="ck-sess-ctx">
              <span className={`orbit-track ${pct >= 85 ? "orbit-track-high" : ""}`}><i style={{ width: `${Math.min(100, pct)}%` }} /></span>
              <span>{pct}% used · {Math.max(0, 100 - pct)}% left{task ? ` · ${task.context_tokens.toLocaleString()} tokens` : ""}</span>
              <span className="sh-s sh-t3">An estimate from the logs. VS Code shows the same thing as the space left until auto-compact, which is slightly less than 100% minus this. The window is 200k or 1M tokens.</span>
            </span>
          ) : <span className="sh-t3">Not known yet</span>}
        </Row>
        {d && <Row label="Permissions">{d.permission_mode === "default" ? "Asks before commands. Edits inside the project run on their own." : d.permission_mode || "Not reported"}</Row>}
        {d && <Row label="Plugins"><List items={d.plugins} empty="None" /></Row>}
        {d && <Row label="MCP servers">{d.mcp.length === 0 ? <span className="sh-t3">None</span> : <ul className="ck-sess-list">{d.mcp.map((m) => <li key={m.name}><span>{m.name}</span><span className={`ck-sess-status ${m.status === "connected" ? "ck-sess-ok" : ""}`}>{m.status || "unknown"}</span></li>)}</ul>}</Row>}
        {d && <Row label="Agents"><List items={d.agents} empty="None" /></Row>}
        {d && <Row label="Skills and tools">{d.skills} skills · {d.tools} tools</Row>}
        {d && d.output_style && <Row label="Output style">{d.output_style}</Row>}
        {d && d.version && <Row label="Claude Code">{d.version}</Row>}
        <Row label="Remote control"><span className="sh-t3">Not available in Jharoka yet</span></Row>
      </dl>
      {!task && <p className="sh-s sh-t3 ck-sess-note">Plugins, MCP servers and agents are listed for conversations started here. Continue this one to see them.</p>}
    </div>
  );
}

function PluginsTab({ task, row }: { task: AgentTask | null; row: SessionRow | null }) {
  const [list, setList] = useState<Plugin[] | null>(null);
  useEffect(() => { claudePlugins().then(setList).catch(() => setList([])); }, []);
  const claude = task ? task.agent === "claude" : row?.provider === "claude";
  const loaded = task?.details.plugins ?? [];
  const on = (list ?? []).filter((p) => p.enabled);
  if (!claude) return <p className="ck-insp-empty sh-s sh-t3">Plugins are a Claude Code feature. This chat uses another agent.</p>;
  return (
    <div className="ck-plug">
      <h3 className="sh-cap">Loaded in this chat</h3>
      {task ? (
        loaded.length === 0
          ? <p className="sh-s sh-t3">{task.session_id ? "None reported yet. The list appears once the chat has started." : "Starting…"}</p>
          : <ul className="ck-plug-list">{loaded.map((n) => <li key={n}><CheckIcon size={12} /><b>{n}</b><span className="sh-s sh-t3">loaded</span></li>)}</ul>
      ) : <p className="sh-s sh-t3">This conversation isn't running in Jharoka. When you continue it here it loads the plugins below, and they are listed here.</p>}
      {task?.lean && <p className="ck-plug-note sh-s">Lean start is on: skills and slash commands are off in this chat, so what a plugin adds as a skill is not available. Plugins that work through hooks still run.</p>}
      <h3 className="sh-cap">Turned on in Claude Code</h3>
      {list === null && <p className="sh-s sh-t3">Loading…</p>}
      {list !== null && on.length === 0 && <p className="sh-s sh-t3">No plugins are turned on.</p>}
      <ul className="ck-plug-list">
        {on.map((p) => (
          <li key={p.id} title={p.description}>
            <CheckIcon size={12} /><b>{p.name}</b>
            <span className="sh-s sh-t3">{[p.skills ? `${p.skills} skills` : "", p.commands ? `${p.commands} commands` : "", p.agents ? `${p.agents} agents` : "", p.hooks ? "hooks" : "", p.mcp ? "MCP" : ""].filter(Boolean).join(" · ") || p.version}</span>
          </li>
        ))}
      </ul>
      <p className="ck-plug-note sh-s sh-t3">Plugins turned on in Claude Code load in every chat Jharoka starts or continues, the same as in VS Code. Manage them from the plugins button in the top bar.</p>
    </div>
  );
}

function TurnTable({ task }: { task: AgentTask }) {
  const show = (n: number | null) => (n == null ? "n/a" : tokens(n));
  return (
    <>
      {task.advice.length > 0 && <ul className="ck-workflow-results sh-s" role="status">{task.advice.map((a) => <li key={a}>{a}</li>)}</ul>}
      <span className="sh-cap">Tokens per turn</span>
      <table className="ck-workflow-turns sh-s">
        <thead><tr><th>Turn</th><th>Chat size after</th><th>New</th><th>Reused</th><th>Out</th><th>Cost</th></tr></thead>
        <tbody>
          {task.turns.map((t, i) => <tr key={i}><td>{i + 1}</td><td className={`ck-turn-${contextLevel(t.context)}`}>{t.context ? tokens(t.context) : "n/a"}{contextLevel(t.context) === "long" ? " · long" : contextLevel(t.context) === "handoff" ? " · hand off" : ""}</td><td>{show(t.input)}</td><td>{show(t.cached)}</td><td>{show(t.output)}</td><td>{t.cost_usd == null ? "n/a" : money(t.cost_usd)}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

function CostTab({ task, row, whole }: { task: AgentTask | null; row: SessionRow | null; whole?: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (task?.status !== "working" && task?.status !== "waiting") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [task?.status]);
  const rows: [string, string][] = [];
  if (task) {
    const started = Date.parse(task.started);
    rows.push(["Model", task.model || "Claude"]);
    if (whole) {
      rows.push(["Whole chat, at API prices", money(whole)]);
      if (task.cost_usd != null) rows.push(["Since it was opened here", money(task.cost_usd)]);
    } else rows.push(["Cost at API prices", task.cost_usd != null ? money(task.cost_usd) : "Not reported yet"]);
    if (Number.isFinite(started)) {
      rows.push(["Started", clock(started)]);
      rows.push([task.status === "working" || task.status === "waiting" ? "Running for" : "Since start", duration(now - started)]);
    }
    rows.push(["Files changed", String(task.files.length)]);
  } else if (row) {
    rows.push(["Model", row.model || "Unknown"]);
    rows.push(["Cost at API prices", money(row.cost)]);
    rows.push(["Tokens", tokens(row.tokens)]);
    rows.push(["Requests", String(row.requests)]);
    rows.push(["Active time", duration(row.active_secs * 1000)]);
    rows.push(["Last active", new Date(row.last_active).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })]);
  }
  if (rows.length === 0) return <p className="ck-insp-empty sh-s sh-t3">Pick a task or conversation to see its cost.</p>;
  return (
    <div className="ck-cost">
      <span className="sh-cap">{task ? "This task" : "This conversation"}</span>
      <dl className="ck-kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {task && task.turns.length > 0 && <TurnTable task={task} />}
    </div>
  );
}

export function Inspector({ chats, project, task, row, whole, wide, picked, canSwitchNow, onPickModel, onWide, onClose, projects, onReload, showChanges }: { projects: ProjectSummary[]; onReload: () => void; showChanges: number; chats: React.ReactNode; project: string; task: AgentTask | null; row: SessionRow | null; whole?: number; wide: boolean; picked: string; canSwitchNow: boolean; onPickModel: (id: string) => void; onWide: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("chats");
  useEffect(() => { if (showChanges) setTab("changes"); }, [showChanges]);
  const changes = useChanges(task, row);
  const changed = projects.length > 0 ? projects.reduce((n, p) => n + p.files.length, 0) : changes.files.length + (changes.changes?.untracked.length ?? 0);
  const tabs: { id: Tab; label: string; icon: React.ReactNode; count?: number; foot?: boolean }[] = [
    { id: "chats", label: "Chats", icon: <MessageIcon size={14} /> },
    { id: "changes", label: "Changes", icon: <PrIcon size={14} />, count: changed || undefined },
    { id: "session", label: "Session", icon: <InfoIcon size={14} />, foot: true },
    { id: "plan", label: "Plan", icon: <ListIcon size={14} />, count: task?.todos.length || undefined, foot: true },
    ...(task?.agent === "local" || row?.provider === "local" ? [] : [{ id: "plugins" as const, label: "Plugins", icon: <PlugIcon size={14} />, foot: true }]),
    { id: "cost", label: "Cost", icon: <GaugeIcon size={14} />, foot: true },
  ];
  const tabButton = (t: (typeof tabs)[number]) => (
    <button key={t.id} id={`ck-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls="ck-tabpanel" tabIndex={tab === t.id ? 0 : -1} className={tab === t.id ? "ck-tab-on" : ""} onClick={() => setTab(t.id)}>
      {t.icon}{t.label}{t.count ? <small>{t.count}</small> : null}
    </button>
  );
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length].id;
      setTab(next);
      document.getElementById(`ck-tab-${next}`)?.focus();
    }
  };
  return (
    <aside className="ck-insp" aria-label="Inspector">
      <div className="ck-tabs" role="tablist" aria-label="Inspector" onKeyDown={onTabKey}>
        {tabs.filter((t) => !t.foot).map(tabButton)}
        <span className="sh-grow" />
        <button type="button" className="sh-icon-btn" onClick={onWide} aria-pressed={wide} aria-label={wide ? "Make the inspector narrower" : "Make the inspector wider"} title={wide ? "Narrower" : "Wider"}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={wide ? "M10 6l-6 6 6 6M14 6l6 6-6 6" : "M4 6l6 6-6 6M20 6l-6 6 6 6"} /></svg>
        </button>
        <button type="button" className="sh-icon-btn ck-insp-close" onClick={onClose} aria-label="Close inspector" title="Close inspector"><CloseIcon size={14} /></button>
      </div>
      <div id="ck-tabpanel" className="ck-tabpanel" role="tabpanel" aria-labelledby={`ck-tab-${tab}`}>
        {tab === "chats" && chats}
        {tab === "changes" && <ChangesTab data={changes} project={project} isolated={!!task?.worktree} projects={projects} onReload={onReload} />}
        {tab === "session" && <SessionTab task={task} row={row} picked={picked} canSwitchNow={canSwitchNow} onPickModel={onPickModel} />}
        {tab === "plan" && <PlanTab task={task} />}
        {tab === "plugins" && <PluginsTab task={task} row={row} />}
        {tab === "cost" && <CostTab task={task} row={row} whole={whole} />}
      </div>
      <div className="ck-tabs ck-tabs-foot" role="tablist" aria-label="Chat details" onKeyDown={onTabKey}>
        {tabs.filter((t) => t.foot).map(tabButton)}
      </div>
    </aside>
  );
}
