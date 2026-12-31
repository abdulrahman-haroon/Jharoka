import { useEffect, useMemo, useRef, useState } from "react";
import { chatProjects, type AgentTask } from "../api";
import { changedLabel, summarize, type ProjectFile, type ProjectSummary } from "../features/changes";
import { Diff } from "./Diff";
import { openCode } from "../features/code";
import { ProjectMark } from "./ProjectMark";
import { ChevronIcon, CodeIcon, PrIcon, RefreshIcon } from "./Icons";

export function useProjectChanges(task: AgentTask | null, session = "") {
  const [found, setFound] = useState<{ id: string; list: ProjectSummary[] } | null>(null);
  const [stamp, setStamp] = useState(0);
  const id = task?.id ?? session;
  useEffect(() => {
    if (!id) return;
    let live = true;
    chatProjects(id).then((all) => live && setFound({ id, list: summarize(all) })).catch(() => live && setFound(null));
    return () => { live = false; };
  }, [id, stamp, task?.status, task?.files.length, task?.refs.length]);
  return { list: found && found.id === id ? found.list : [], reload: () => setStamp((n) => n + 1) };
}

const Counts = ({ add, del }: { add: number; del: number }) => <><span className="ck-plus">+{add}</span><span className="ck-minus">−{del}</span></>;

const openFile = (project: string, path?: string) => openCode({ project, path, diff: !!path, changes: true, back: true });

const why = (p: ProjectSummary) => (p.own ? "This chat runs in an isolated copy. Review it from the Changes tab." : "Add this folder as a project to open it here.");

function Head({ p }: { p: ProjectSummary }) {
  return (
    <>
      <ProjectMark project={p.name} />
      <b className="ck-proj-name">{p.name}</b>
      {(p.own || p.role) && <span className="ck-proj-tag">{p.own ? "this chat" : p.role}</span>}
      <span className="sh-t3">{!p.git ? "not a Git folder" : p.files.length ? `${p.files.length} file${p.files.length === 1 ? "" : "s"}` : "no changes"}</span>
      <span className="sh-grow" />
      {p.files.length > 0 && <Counts add={p.add} del={p.del} />}
    </>
  );
}

function FileRow({ p, file }: { p: ProjectSummary; file: ProjectFile }) {
  const [shut, setShut] = useState(false);
  const cut = file.path.lastIndexOf("/") + 1;
  return (
    <li>
      <div className="ck-bp-file">
        <button type="button" className="ck-bp-fold" aria-expanded={!file.fresh && !shut} disabled={file.fresh} title={file.path} onClick={() => setShut(!shut)}>
          <span className="ck-bp-chev" aria-hidden="true">{!file.fresh && <ChevronIcon size={11} up={!shut} />}</span>
          <span className={file.mine ? "ck-mine" : "ck-mine ck-mine-off"} role={file.mine ? "img" : undefined} aria-label={file.mine ? "Edited by this chat" : undefined} />
          <span className="ck-bp-name">{file.path.slice(cut)}</span>
          <span className="ck-bp-dir sh-t3">{file.path.slice(0, cut)}</span>
          <span className="sh-grow" />
          {file.fresh ? <span className="ck-bp-new">new</span> : <Counts add={file.add} del={file.del} />}
        </button>
        {p.open && <button type="button" className="sh-icon-btn ck-bp-open" title={`Open ${file.path} in the Code page`} aria-label={`Open ${file.path} in the Code page`} onClick={() => openFile(p.name, file.path)}><CodeIcon size={13} /></button>}
      </div>
      {!file.fresh && !shut && <div className="ck-diff ck-wrap ck-bp-diff"><Diff patch={file.body} /></div>}
    </li>
  );
}

export function ProjectGroups({ list, onRefresh }: { list: ProjectSummary[]; onRefresh: () => void }) {
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const toggle = (name: string) => setShut((all) => { const next = new Set(all); if (!next.delete(name)) next.add(name); return next; });
  const files = list.reduce((n, p) => n + p.files.length, 0);
  return (
    <div className="ck-bp">
      <div className="ck-bp-top sh-s">
        <b>{files === 0 ? "No changes yet" : `${files} file${files === 1 ? "" : "s"} changed`}</b>
        {files > 0 && <Counts add={list.reduce((n, p) => n + p.add, 0)} del={list.reduce((n, p) => n + p.del, 0)} />}
        <span className="sh-grow" />
        <button type="button" className="sh-icon-btn" title="Refresh" aria-label="Refresh" onClick={onRefresh}><RefreshIcon size={13} /></button>
      </div>
      {list.map((p) => (
        <section key={p.name} className="ck-bp-card">
          <div className="ck-bp-head sh-s">
            <button type="button" className="ck-bp-toggle" aria-expanded={p.files.length > 0 && !shut.has(p.name)} disabled={p.files.length === 0} onClick={() => toggle(p.name)}>
              <Head p={p} />
            </button>
            {p.files.length > 0 && <button type="button" className="sh-btn ck-bp-code" disabled={!p.open} title={p.open ? `Open ${p.name} in the Code page` : why(p)} onClick={() => openFile(p.name)}><CodeIcon size={13} />Open</button>}
          </div>
          {p.files.length > 0 && !shut.has(p.name) && <ul>{p.files.map((f) => <FileRow key={f.path} p={p} file={f} />)}</ul>}
          {p.truncated && <p className="ck-bp-note sh-s sh-t3">Shown in part.</p>}
        </section>
      ))}
      {list.some((p) => p.files.some((f) => f.mine)) && <p className="ck-bp-key sh-s sh-t3"><span className="ck-mine" aria-hidden="true" />Edited by this chat</p>}
    </div>
  );
}

export function ChangedButton({ list, onPanel, onReload }: { list: ProjectSummary[]; onPanel?: () => void; onReload: () => void }) {
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const label = useMemo(() => changedLabel(list), [list]);
  const toggle = () => {
    onReload();
    if (onPanel) return onPanel();
    if (place) return setPlace(null);
    const r = button.current!.getBoundingClientRect();
    const width = Math.min(420, window.innerWidth - 16);
    setPlace({ width, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), bottom: window.innerHeight - r.top + 6 });
  };
  useEffect(() => {
    if (!place) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.(".ck-changed")) setPlace(null); };
    const events = ["pointerdown", "keydown", "resize"] as const;
    events.forEach((n) => window.addEventListener(n, away));
    return () => events.forEach((n) => window.removeEventListener(n, away));
  }, [place]);
  if (!label) return null;
  return (
    <span className="ck-changed">
      <button ref={button} type="button" className="ck-strip-item ck-strip-btn" aria-expanded={onPanel ? undefined : !!place} title="Uncommitted changes in this chat's projects" onClick={toggle}>
        <PrIcon size={13} />{label.text} <Counts add={label.add} del={label.del} />
      </button>
      {place && (
        <ul className="ck-changed-pop sh-s" style={place} aria-label="Changes by project">
          {list.map((p) => (
            <li key={p.name}>
              <button type="button" className="ck-proj-head" disabled={!p.open || p.files.length === 0} title={p.open ? undefined : why(p)} onClick={() => { setPlace(null); openFile(p.name); }}>
                <Head p={p} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
