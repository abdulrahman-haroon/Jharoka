import { contextLevel } from "../../features/contextLevel";
import { useEffect, useMemo, useState } from "react";
import { claudePlugins, sessionDiff, taskChanges, type Plugin, type AgentTask, type Changes, type SessionRow } from "../../api";
import { modelName } from "../../features/models";
import { ModelSelect } from "./ModelSelect";
import { Diff } from "../Diff";
import { GitBar } from "../GitBar";
import { openCode } from "../../features/code";
import { CheckIcon, CloseIcon, GaugeIcon, InfoIcon, ListIcon, MessageIcon, PlugIcon, PrIcon } from "../Icons";
import { duration, money, tokens } from "../../format";
import { clock } from "../../features/projects";

type Tab = "chats" | "changes" | "session" | "plan" | "plugins" | "cost";
type FilePatch = { file: string; add: number; del: number; body: string };

export function splitPatch(patch: string): FilePatch[] {
  const out: { file: string; add: number; del: number; lines: string[] }[] = [];
  for (const line of patch.split("\n")) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) { out.push({ file: head[2], add: 0, del: 0, lines: [] }); continue; }
    if (out.length === 0) {
      if (!line.trim()) continue;
      out.push({ file: "Changes", add: 0, del: 0, lines: [] });
    }
    const cur = out[out.length - 1];
    if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) |old mode|new mode)/.test(line)) continue;
    cur.lines.push(line);
    if (line.startsWith("+")) cur.add += 1;
    else if (line.startsWith("-")) cur.del += 1;
  }
  return out.map(({ lines, ...rest }) => ({ ...rest, body: lines.join("\n").replace(/\n+$/, "") }));
}

export function useChanges(task: AgentTask | null, row: { id: string } | null) {
  const [changes, setChanges] = useState<Changes | null>(null);
  const [error, setError] = useState("");
  const id = task?.id ?? row?.id ?? "";
  const load = () => {
    if (!id) return;
    setError("");
    (task ? taskChanges(task.id) : sessionDiff(id)).then(setChanges).catch((e) => setError(String(e)));
  };
  useEffect(() => { setChanges(null); setError(""); }, [id]);
  useEffect(load, [id, task?.status, task?.files.length]);
  const files = useMemo(() => splitPatch(changes?.patch ?? ""), [changes]);
  return { id, changes, error, files, load };
}

type TreeNode = { name: string; path: string; folders: TreeNode[]; files: { name: string; index: number }[] };

function buildTree(files: FilePatch[]): TreeNode {
  const root: TreeNode = { name: "", path: "", folders: [], files: [] };
  files.forEach((f, index) => {
    const parts = f.file.split("/");
    let node = root;
    parts.slice(0, -1).forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let next = node.folders.find((x) => x.name === part);
      if (!next) { next = { name: part, path, folders: [], files: [] }; node.folders.push(next); }
      node = next;
    });
    node.files.push({ name: parts[parts.length - 1], index });
  });
  const squash = (n: TreeNode): TreeNode => {
    n.folders = n.folders.map(squash);
    while (n.path && n.files.length === 0 && n.folders.length === 1) {
      const only = n.folders[0];
      n = { ...only, name: `${n.name}/${only.name}` };
    }
    return n;
  };
  root.folders = root.folders.map(squash);
  return root;
}

function counts(files: FilePatch[], node: TreeNode): { add: number; del: number } {
  const own = node.files.reduce((t, f) => ({ add: t.add + files[f.index].add, del: t.del + files[f.index].del }), { add: 0, del: 0 });
  return node.folders.reduce((t, c) => { const x = counts(files, c); return { add: t.add + x.add, del: t.del + x.del }; }, own);
}

function Tree({ files, node, depth, closed, toggle, current, onPick }: { files: FilePatch[]; node: TreeNode; depth: number; closed: Set<string>; toggle: (path: string) => void; current: number; onPick: (i: number) => void }) {
  return (
    <>
      {node.folders.map((f) => {
        const shut = closed.has(f.path);
        const c = counts(files, f);
        return (
          <li key={f.path}>
            <button type="button" className="ck-tree-dir" style={{ paddingLeft: 6 + depth * 12 }} aria-expanded={!shut} onClick={() => toggle(f.path)}>
              <span className="ck-chev" aria-hidden="true">{shut ? "▸" : "▾"}</span>
              <span className="ck-file-name sh-mono" title={f.path}>{f.name}</span>
              <span className="ck-plus">+{c.add}</span><span className="ck-minus">−{c.del}</span>
            </button>
            {!shut && <ul><Tree files={files} node={f} depth={depth + 1} closed={closed} toggle={toggle} current={current} onPick={onPick} /></ul>}
          </li>
        );
      })}
      {node.files.map((f) => (
        <li key={f.index}>
          <button type="button" className={`ck-tree-file ${f.index === current ? "ck-file-on" : ""}`} style={{ paddingLeft: 20 + depth * 12 }} onClick={() => onPick(f.index)}>
            <span className="ck-file-name sh-mono" title={files[f.index].file}>{f.name}</span>
            {files[f.index].add > 0 && <span className="ck-plus">+{files[f.index].add}</span>}
            {files[f.index].del > 0 && <span className="ck-minus">−{files[f.index].del}</span>}
          </button>
        </li>
      ))}
    </>
  );
}

function ChangesTab({ data, project, isolated }: { data: ReturnType<typeof useChanges>; project: string; isolated: boolean }) {
  const { id, changes, error, files, load } = data;
  const [pick, setPick] = useState(0);
  const [all, setAll] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [folded, setFolded] = useState<Set<number>>(new Set());
  const [showTree, setShowTree] = useState(true);
  useEffect(() => { setPick(0); setFolded(new Set()); }, [id]);
  const tree = useMemo(() => buildTree(files), [files]);
  const shown = files[Math.min(pick, files.length - 1)];
  const toggleDir = (path: string) => setClosed((c) => { const n = new Set(c); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const toggleFile = (i: number) => setFolded((c) => { const n = new Set(c); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const choose = (i: number) => {
    setPick(i);
    if (all) {
      setFolded((c) => { const n = new Set(c); n.delete(i); return n; });
      requestAnimationFrame(() => document.getElementById(`ck-f-${i}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  };
  if (!id) return <p className="ck-insp-empty sh-s sh-t3">Pick a task or conversation to see what it changed.</p>;
  const total = files.reduce((t, f) => ({ add: t.add + f.add, del: t.del + f.del }), { add: 0, del: 0 });
  return (
    <div className="ck-changes">
      <div className="ck-changes-top">
        {project && <button type="button" className="sh-link" onClick={() => openCode({ project, changes: true })}>Review in Code view</button>}
        <span className="sh-grow" />
        <button type="button" className="sh-link" onClick={load}>Refresh</button>
      </div>
      {project && !isolated && <GitBar key={project} project={project} stamp={changes} onDone={load} />}
      {error.includes("isn't a git repository") ? <p className="ck-insp-empty sh-s sh-t3">Changes are tracked with Git, and this folder isn't a Git repository.</p> : error && <p className="sh-error" role="alert">{error}</p>}
      {!changes && !error && <p className="ck-insp-empty sh-s sh-t3">Reading changes…</p>}
      {changes && files.length === 0 && changes.untracked.length === 0 && <p className="ck-insp-empty sh-s sh-t3">No changes yet.</p>}
      {files.length > 0 && (
        <div className="ck-changes-tools">
          <button type="button" className={`sh-chip-btn ${all ? "sh-chip-on" : ""}`} aria-pressed={all} onClick={() => setAll(true)}>All files</button>
          <button type="button" className={`sh-chip-btn ${all ? "" : "sh-chip-on"}`} aria-pressed={!all} onClick={() => setAll(false)}>One file</button>
          {all && <button type="button" className="sh-chip-btn" onClick={() => setFolded(folded.size ? new Set() : new Set(files.map((_, i) => i)))}>{folded.size ? "Expand all" : "Collapse all"}</button>}
          <span className="sh-grow" />
          <label className="ck-wrap-toggle sh-s"><input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> Wrap lines</label>
        </div>
      )}
      {files.length > 0 && (
        <div className="ck-tree-box">
          <button type="button" className="ck-tree-head" aria-expanded={showTree} onClick={() => setShowTree((v) => !v)}>
            <span className="ck-chev" aria-hidden="true">{showTree ? "▾" : "▸"}</span>
            <span>{files.length} file{files.length === 1 ? "" : "s"} changed</span>
            <span className="sh-grow" />
            <span className="ck-plus">+{total.add}</span><span className="ck-minus">−{total.del}</span>
          </button>
          {showTree && <ul className="ck-tree" aria-label="Changed files"><Tree files={files} node={tree} depth={0} closed={closed} toggle={toggleDir} current={pick} onPick={choose} /></ul>}
        </div>
      )}
      {changes && changes.untracked.length > 0 && (
        <div className="ck-untracked sh-s"><span className="sh-cap">New files</span>{changes.untracked.map((f) => <span key={f} className="sh-mono" title={f}>{f}</span>)}</div>
      )}
      {!all && shown && (
        <section className={`ck-diff ${wrap ? "ck-wrap" : ""}`}>
          <h3 className="ck-diff-head sh-mono">{shown.file}<span className="ck-plus">+{shown.add}</span><span className="ck-minus">−{shown.del}</span></h3>
          <Diff patch={shown.body} />
        </section>
      )}
      {all && files.map((f, i) => (
        <section key={f.file + i} id={`ck-f-${i}`} className={`ck-diff ${wrap ? "ck-wrap" : ""} ${i === pick ? "ck-diff-cur" : ""}`}>
          <h3 className="ck-diff-head sh-mono">
            <button type="button" className="ck-diff-toggle" aria-expanded={!folded.has(i)} onClick={() => toggleFile(i)}>
              <span className="ck-chev" aria-hidden="true">{folded.has(i) ? "▸" : "▾"}</span>
              <span className="ck-diff-name" title={f.file}>{f.file}</span>
            </button>
            <span className="ck-plus">+{f.add}</span><span className="ck-minus">−{f.del}</span>
          </h3>
          {!folded.has(i) && <Diff patch={f.body} />}
        </section>
      ))}
      {changes?.truncated && <p className="ck-insp-empty sh-s sh-t3">Shown in part.</p>}
    </div>
  );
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

export function Inspector({ chats, project, task, row, whole, wide, picked, canSwitchNow, onPickModel, onWide, onClose }: { chats: React.ReactNode; project: string; task: AgentTask | null; row: SessionRow | null; whole?: number; wide: boolean; picked: string; canSwitchNow: boolean; onPickModel: (id: string) => void; onWide: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("chats");
  const changes = useChanges(task, row);
  const changed = changes.files.length + (changes.changes?.untracked.length ?? 0);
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
        {tab === "changes" && <ChangesTab data={changes} project={project} isolated={!!task?.worktree} />}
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
