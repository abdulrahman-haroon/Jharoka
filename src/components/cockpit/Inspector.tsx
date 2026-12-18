import { useEffect, useMemo, useState } from "react";
import { sessionDiff, taskChanges, type AgentTask, type Changes, type Session, type SessionRow } from "../../api";
import { Diff } from "../Diff";
import { FilesPanel } from "../FilesPanel";
import { CheckIcon, CloseIcon } from "../Icons";
import { duration, money, tokens } from "../../format";
import { clock } from "../../features/projects";

type Tab = "changes" | "files" | "plan" | "cost";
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

function useChanges(task: AgentTask | null, row: SessionRow | null) {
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

function ChangesTab({ data }: { data: ReturnType<typeof useChanges> }) {
  const { id, changes, error, files, load } = data;
  const [pick, setPick] = useState(0);
  useEffect(() => setPick(0), [id]);
  const shown = files[Math.min(pick, files.length - 1)];
  if (!id) return <p className="ck-insp-empty sh-s sh-t3">Pick a task or conversation to see what it changed.</p>;
  return (
    <div className="ck-changes">
      {error && <p className="sh-error" role="alert">{error}</p>}
      {!changes && !error && <p className="ck-insp-empty sh-s sh-t3">Reading changes…</p>}
      {changes && files.length === 0 && changes.untracked.length === 0 && <p className="ck-insp-empty sh-s sh-t3">No changes yet.</p>}
      {files.length > 0 && (
        <ul className="ck-files" aria-label="Changed files">
          {files.map((f, i) => (
            <li key={f.file + i}>
              <button type="button" className={i === pick ? "ck-file-on" : ""} aria-pressed={i === pick} onClick={() => setPick(i)}>
                <span className="sh-dot sh-done" aria-hidden="true" />
                <span className="ck-file-name sh-mono" title={f.file}>{f.file}</span>
                {f.add > 0 && <span className="ck-plus">+{f.add}</span>}
                {f.del > 0 && <span className="ck-minus">−{f.del}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {changes && changes.untracked.length > 0 && (
        <div className="ck-untracked sh-s"><span className="sh-cap">New files</span>{changes.untracked.map((f) => <span key={f} className="sh-mono" title={f}>{f}</span>)}</div>
      )}
      {shown && <div className="ck-diff"><Diff patch={shown.body} /></div>}
      <div className="ck-insp-foot sh-s sh-t3">
        <span>{changes?.truncated ? "Shown in part. " : ""}Everything that differs from the last commit.</span>
        <button type="button" className="sh-link" onClick={load}>Refresh</button>
      </div>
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

function CostTab({ task, row, live }: { task: AgentTask | null; row: SessionRow | null; live: Session | null }) {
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
    rows.push(["Cost at API prices", task.cost_usd != null ? money(task.cost_usd) : "Not reported yet"]);
    if (live?.context_pct != null) rows.push(["Context used", `${Math.round(live.context_pct)}%`]);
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
    </div>
  );
}

export function Inspector({ project, task, row, live, onClose }: { project: string; task: AgentTask | null; row: SessionRow | null; live: Session | null; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("changes");
  const changes = useChanges(task, row);
  const changed = changes.files.length + (changes.changes?.untracked.length ?? 0);
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "changes", label: "Changes", count: changed || undefined },
    { id: "files", label: "Files" },
    { id: "plan", label: "Plan", count: task?.todos.length || undefined },
    { id: "cost", label: "Cost" },
  ];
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
        {tabs.map((t) => (
          <button key={t.id} id={`ck-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls="ck-tabpanel" tabIndex={tab === t.id ? 0 : -1} className={tab === t.id ? "ck-tab-on" : ""} onClick={() => setTab(t.id)}>
            {t.label}{t.count ? <small>{t.count}</small> : null}
          </button>
        ))}
        <span className="sh-grow" />
        <button type="button" className="sh-icon-btn ck-insp-close" onClick={onClose} aria-label="Close inspector" title="Close inspector"><CloseIcon size={14} /></button>
      </div>
      <div id="ck-tabpanel" className="ck-tabpanel" role="tabpanel" aria-labelledby={`ck-tab-${tab}`}>
        {tab === "changes" && <ChangesTab data={changes} />}
        {tab === "files" && (project ? <div className="ck-files-panel"><FilesPanel project={project} /></div> : <p className="ck-insp-empty sh-s sh-t3">Pick a project.</p>)}
        {tab === "plan" && <PlanTab task={task} />}
        {tab === "cost" && <CostTab task={task} row={row} live={live} />}
      </div>
    </aside>
  );
}
