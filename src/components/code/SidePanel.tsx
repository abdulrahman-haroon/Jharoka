import { useCallback, useEffect, useState, type ReactNode } from "react";
import { codeCommit, codeLog, codeSearch, gitPick, projectTree, type CodeChange, type CodeCommit, type CodeGit, type CodeSearch, type FileEntry } from "../../api";
import { since } from "../../format";
import { SearchSelect } from "../SearchSelect";
import { ChevronIcon, FolderIcon } from "../Icons";

export type View = "files" | "search" | "changes" | "history";
export type Target = { path: string; rev?: string; line?: number };
type Open = (target: Target, pin?: boolean) => void;

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const STATUS: Record<string, string> = { M: "Modified", A: "Added", D: "Deleted", U: "Untracked", T: "Type changed" };

const Mark = ({ status }: { status: string }) => <b className={`code-status code-status-${status}`} title={STATUS[status] ?? status}>{status}</b>;

export function FileMark({ name }: { name: string }) {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return <span className="code-ext" data-ext={ext} aria-hidden="true">{ext.slice(0, 2) || "·"}</span>;
}

type TreeProps = { project: string; expanded: ReadonlySet<string>; onToggle: (dir: string) => void; active: string; changes: CodeChange[]; stamp: number; onOpen: Open };

export function Tree({ project, expanded, onToggle, active, changes, stamp, onOpen }: TreeProps) {
  const [entries, setEntries] = useState<Record<string, FileEntry[]>>({});
  const [error, setError] = useState("");
  const wanted = ["", ...expanded].join("\n");
  const signature = changes.map((c) => c.status + c.path).join("\n");
  useEffect(() => {
    let live = true;
    for (const dir of wanted.split("\n")) {
      projectTree(project, dir)
        .then((list) => { if (live) setEntries((all) => ({ ...all, [dir]: list })); })
        .catch((e) => { if (live && !dir) setError(String(e)); });
    }
    return () => { live = false; };
  }, [project, wanted, signature, stamp]);

  const rows = (dir: string, depth: number): ReactNode =>
    (entries[dir] ?? []).map((e) => {
      const path = join(dir, e.name);
      const open = expanded.has(path);
      const status = e.dir ? "" : changes.find((c) => c.path === path)?.status ?? "";
      const dirty = e.dir && changes.some((c) => c.path.startsWith(`${path}/`));
      return (
        <li key={path}>
          <button type="button" className={`code-row ${active === path ? "code-row-on" : ""} ${status || dirty ? "code-row-dirty" : ""}`} style={{ paddingLeft: 8 + depth * 12 }} aria-expanded={e.dir ? open : undefined} title={path} data-path={path} onClick={() => (e.dir ? onToggle(path) : onOpen({ path }))} onDoubleClick={() => !e.dir && onOpen({ path }, true)}>
            <span className={`code-chev ${open ? "code-chev-open" : ""}`} aria-hidden="true">{e.dir && <ChevronIcon size={12} />}</span>
            {e.dir ? <FolderIcon size={14} /> : <FileMark name={e.name} />}
            <span className="code-name">{e.name}</span>
            {status && <Mark status={status} />}
            {dirty && <i className="code-dot" title="Has changes" />}
          </button>
          {e.dir && open && <ul>{rows(path, depth + 1)}</ul>}
        </li>
      );
    });

  if (error) return <p className="code-empty" role="alert">{error}</p>;
  if (!entries[""]) return <p className="code-empty">Loading…</p>;
  return <ul className="code-list" aria-label="Files">{entries[""].length ? rows("", 0) : <li className="code-empty">Empty folder.</li>}</ul>;
}

type Node = { name: string; path: string; folders: Node[]; files: CodeChange[] };

function nest(changes: CodeChange[]): Node {
  const root: Node = { name: "", path: "", folders: [], files: [] };
  for (const change of changes) {
    let node = root;
    for (const part of change.path.split("/").slice(0, -1)) {
      let next = node.folders.find((f) => f.name === part);
      if (!next) { next = { name: part, path: join(node.path, part), folders: [], files: [] }; node.folders.push(next); }
      node = next;
    }
    node.files.push(change);
  }
  const compact = (node: Node): Node => {
    let at = node;
    while (at.files.length === 0 && at.folders.length === 1) at = { ...at.folders[0], name: `${at.name}/${at.folders[0].name}` };
    return { ...at, folders: at.folders.map(compact) };
  };
  return { ...root, folders: root.folders.map(compact) };
}

function ChangeRows({ changes, rev, active, tree, onOpen, indent = 8 }: { changes: CodeChange[]; rev: string; active: string; tree: boolean; onOpen: Open; indent?: number }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (path: string) => setClosed((all) => { const next = new Set(all); if (!next.delete(path)) next.add(path); return next; });
  const file = (c: CodeChange, depth: number) => (
    <li key={c.path}>
      <button type="button" className={`code-row ${active === `${rev}:${c.path}` ? "code-row-on" : ""}`} style={{ paddingLeft: indent + depth * 12 + (tree ? 18 : 0) }} title={c.path} data-path={c.path} onClick={() => onOpen({ path: c.path, rev })} onDoubleClick={() => onOpen({ path: c.path, rev }, true)}>
        <FileMark name={base(c.path)} />
        <span className="code-name">{base(c.path)}{!tree && <small>{folder(c.path)}</small>}</span>
        <Mark status={c.status} />
      </button>
    </li>
  );
  const level = (node: Node, depth: number): ReactNode => (
    <>
      {node.folders.map((f) => (
        <li key={f.path}>
          <button type="button" className="code-row" style={{ paddingLeft: indent + depth * 12 }} aria-expanded={!closed.has(f.path)} title={f.path} data-path={f.path} onClick={() => toggle(f.path)}>
            <span className={`code-chev ${closed.has(f.path) ? "" : "code-chev-open"}`} aria-hidden="true"><ChevronIcon size={12} /></span>
            <FolderIcon size={14} />
            <span className="code-name">{f.name}</span>
          </button>
          {!closed.has(f.path) && <ul>{level(f, depth + 1)}</ul>}
        </li>
      ))}
      {node.files.map((c) => file(c, depth))}
    </>
  );
  return <>{tree ? level(nest(changes), 0) : changes.map((c) => file(c, 0))}</>;
}

export function Changes({ git, tree, active, onOpen }: { git: CodeGit | null; tree: boolean; active: string; onOpen: Open }) {
  if (!git) return <p className="code-empty">Reading changes…</p>;
  if (!git.repo) return <p className="code-empty">This folder isn't a Git repository.</p>;
  return (
    <>
      <h3 className="code-day">Not committed</h3>
      {git.changes.length === 0
        ? <p className="code-empty">Nothing has changed since the last commit.</p>
        : <ul className="code-list" aria-label="Changed files"><ChangeRows changes={git.changes} rev="work" tree={tree} active={active} onOpen={onOpen} /></ul>}
      {git.fork && (
        <>
          <h3 className="code-day">Committed on {git.branch}, compared with {git.base}</h3>
          {git.branch_changes.length === 0
            ? <p className="code-empty">No committed changes yet.</p>
            : <ul className="code-list" aria-label="Files changed on this branch"><ChangeRows changes={git.branch_changes} rev={`branch:${git.fork}`} tree={tree} active={active} onOpen={onOpen} /></ul>}
        </>
      )}
    </>
  );
}

const KIND = /^(feat|fix|docs|chore|refactor|test|perf|style|build|ci|revert)(\([^)]*\))?!?:\s*/i;

function day(at: number) {
  const date = new Date(at * 1000);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

const initials = (name: string) => name.split(/[\s,]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export function History({ project, path, git, tree, active, onClearPath, onOpen, onDone }: { project: string; path: string | null; git: CodeGit; tree: boolean; active: string; onClearPath: () => void; onOpen: Open; onDone: () => void }) {
  const [from, setFrom] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState({ text: "", failed: false });
  const repo = git.repo;
  const other = from && from !== git.branch ? from : "";
  const [commits, setCommits] = useState<CodeCommit[] | null>(null);
  const [more, setMore] = useState(false);
  const [shown, setShown] = useState<Record<string, CodeChange[]>>({});
  const [error, setError] = useState("");
  const load = useCallback((skip: number) => {
    codeLog(project, path, other || null, skip)
      .then((page) => { setCommits((all) => (skip ? [...(all ?? []), ...page] : page)); setMore(page.length === 100); })
      .catch((e) => setError(String(e)));
  }, [project, path, other, git.branch]);
  useEffect(() => { setCommits(null); setShown({}); setPicked(new Set()); setError(""); if (repo) load(0); }, [load, repo]);

  const pick = (hash: string) => setPicked((all) => { const next = new Set(all); if (!next.delete(hash)) next.add(hash); return next; });
  const copy = () => {
    const oldestFirst = (commits ?? []).filter((c) => picked.has(c.hash)).map((c) => c.hash).reverse();
    setBusy(true);
    setResult({ text: "", failed: false });
    gitPick(project, oldestFirst)
      .then((text) => { setResult({ text, failed: false }); setPicked(new Set()); load(0); })
      .catch((e) => setResult({ text: String(e), failed: true }))
      .finally(() => { setBusy(false); onDone(); });
  };

  const toggle = (hash: string) => {
    if (shown[hash]) { setShown(({ [hash]: _, ...rest }) => rest); return; }
    codeCommit(project, hash).then((files) => setShown((all) => ({ ...all, [hash]: files }))).catch((e) => setError(String(e)));
  };

  if (!repo) return <p className="code-empty">History comes from Git, and this folder isn't a Git repository.</p>;
  return (
    <>
      {path && <button type="button" className="code-filter" onClick={onClearPath} title="Show the whole project's history">Only {base(path)} ×</button>}
      {git.branches.length > 1 && (
        <div className="code-from">
          <SearchSelect label="Show commits from" className="sh-input" value={other || git.branch} onChange={(b) => { setFrom(b); setResult({ text: "", failed: false }); }} options={git.branches.map((b) => ({ value: b, label: b === git.branch ? `${b} (current)` : b }))} />
          {other && <p>Tick what to copy into <b>{git.branch}</b>.</p>}
        </div>
      )}
      {result.text && <p className={result.failed ? "sh-error code-picked" : "code-empty"} role={result.failed ? "alert" : "status"}>{result.text}</p>}
      {error && <p className="code-empty" role="alert">{error}</p>}
      {!commits && !error && <p className="code-empty">Reading history…</p>}
      {commits?.length === 0 && <p className="code-empty">{other ? `Nothing on ${other} that ${git.branch} doesn't have.` : "No commits yet."}</p>}
      <ul className="code-list" aria-label="Commits">
        {commits?.map((c, i) => {
          const kind = KIND.exec(c.subject);
          const when = day(c.at);
          return (
            <li key={c.hash} className={shown[c.hash] ? "code-open" : ""}>
              {(i === 0 || day(commits[i - 1].at) !== when) && <h3 className="code-day">{when}</h3>}
              <div className="code-node">
                {other && <input type="checkbox" className="code-tick" aria-label={`Select ${c.subject}`} checked={picked.has(c.hash)} onChange={() => pick(c.hash)} />}
                <button type="button" className="code-commit" aria-expanded={!!shown[c.hash]} title={`${c.short} by ${c.author}\n${c.subject}`} onClick={() => toggle(c.hash)}>
                  <span className="code-subject">
                    {kind && <b className={`code-kind code-kind-${kind[1].toLowerCase()}`}>{kind[1].toLowerCase()}</b>}
                    {c.merge && <b className="code-kind">merge</b>}
                    {kind ? c.subject.slice(kind[0].length) : c.subject}
                  </span>
                  <small>
                    <i className="code-avatar" aria-hidden="true">{initials(c.author)}</i>
                    <span>{c.author}</span>
                    <code>{c.short}</code>
                    <time>{since(new Date(c.at * 1000).toISOString(), Date.now())}</time>
                  </small>
                </button>
                {shown[c.hash] && <ul className="code-commit-files"><ChangeRows changes={shown[c.hash]} rev={c.hash} tree={tree} active={active} onOpen={onOpen} indent={4} /></ul>}
              </div>
            </li>
          );
        })}
      </ul>
      {more && <button type="button" className="sh-link code-more" onClick={() => load(commits!.length)}>Show older commits</button>}
      {picked.size > 0 && <div className="code-pickbar"><button type="button" className="sh-btn sh-pri" disabled={busy} title={`Copy into ${git.branch}`} onClick={copy}>{busy ? "Cherry-picking…" : `Cherry-pick ${picked.size} commit${picked.size === 1 ? "" : "s"}`}</button></div>}
    </>
  );
}

export function Search({ project, query, onQuery, onOpen }: { project: string; query: string; onQuery: (q: string) => void; onOpen: Open }) {
  const [result, setResult] = useState<CodeSearch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setError("");
    if (query.trim().length < 2) { setResult(null); setBusy(false); return; }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => codeSearch(project, query).then((r) => live && setResult(r)).catch((e) => live && setError(String(e))).finally(() => live && setBusy(false)), 300);
    return () => { live = false; clearTimeout(t); };
  }, [project, query]);
  const files = new Map<string, CodeSearch["hits"]>();
  for (const hit of result?.hits ?? []) files.set(hit.path, [...(files.get(hit.path) ?? []), hit]);
  return (
    <>
      <input className="sh-input code-input" type="search" autoFocus value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search in files" aria-label="Search in files" />
      {error && <p className="code-empty" role="alert">{error}</p>}
      {busy && <p className="code-empty">Searching…</p>}
      {!busy && result && <p className="code-empty">{result.hits.length === 0 ? "No matches." : `${result.hits.length}${result.capped ? "+" : ""} matches in ${files.size} file${files.size === 1 ? "" : "s"}`}</p>}
      <ul className="code-list" aria-label="Search results">
        {[...files].map(([path, hits]) => (
          <li key={path}>
            <div className="code-row code-hitfile" title={path} data-path={path}><FileMark name={base(path)} /><span className="code-name">{base(path)}<small>{folder(path)}</small></span></div>
            <ul>
              {hits.map((h) => (
                <li key={h.line}><button type="button" className="code-row code-hit" onClick={() => onOpen({ path, line: h.line })}><small>{h.line}</small><span className="code-name">{h.text}</span></button></li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}
