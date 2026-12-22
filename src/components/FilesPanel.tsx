import { useEffect, useState, type ReactNode } from "react";
import { projectFile, projectFind, projectTree, type FileEntry, type FileHit, type FileView } from "../api";
import { ChevronIcon, FolderIcon } from "./Icons";
import { useLightbox } from "./Lightbox";

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function FilesPanel({ project, focusView = false }: { project: string; focusView?: boolean }) {
  const [tree, setTree] = useState<Record<string, FileEntry[]>>({});
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState("");
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<FileHit[] | null>(null);
  const lightbox = useLightbox();

  useEffect(() => { setTree({}); setOpen(new Set()); setFile(null); setQuery(""); }, [project]);
  useEffect(() => {
    const q = query.trim();
    if (!q) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => projectFind(project, q).then((h) => live && setHits(h)).catch((e) => live && setError(String(e))), 150);
    return () => { live = false; clearTimeout(t); };
  }, [project, query]);
  const load = (dir: string) => projectTree(project, dir).then((e) => setTree((t) => ({ ...t, [dir]: e }))).catch((e) => setError(String(e)));
  useEffect(() => { setError(""); void load(""); }, [project]);

  const toggle = (path: string) => {
    setError("");
    const next = new Set(open);
    if (next.has(path)) next.delete(path);
    else { next.add(path); if (!tree[path]) void load(path); }
    setOpen(next);
  };
  const pick = (path: string) => {
    setError("");
    projectFile(project, path).then(setFile).catch((e) => setError(String(e)));
  };
  const openHit = (hit: FileHit) => {
    setError("");
    if (hit.dir) { setQuery(""); const next = new Set(open); const parts = hit.path.split("/"); parts.forEach((_, i) => next.add(parts.slice(0, i + 1).join("/"))); setOpen(next); parts.forEach((_, i) => { const d = parts.slice(0, i + 1).join("/"); if (!tree[d]) void load(d); }); return; }
    pick(hit.path);
  };

  const rows = (dir: string, depth: number): ReactNode =>
    (tree[dir] ?? []).map((e) => {
      const path = join(dir, e.name);
      const isOpen = open.has(path);
      return (
        <li key={path}>
          <button type="button" className={`files-entry ${file?.path === path ? "files-on" : ""}`} style={{ paddingLeft: 8 + depth * 14 }} aria-expanded={e.dir ? isOpen : undefined} onClick={() => (e.dir ? toggle(path) : pick(path))}>
            <span className={`files-chev ${e.dir && isOpen ? "files-chev-open" : ""}`} aria-hidden="true">{e.dir && <ChevronIcon size={12} />}</span>
            {e.dir ? <FolderIcon size={14} /> : <span className="files-dot" aria-hidden="true" />}
            <span>{e.name}</span>
            {!e.dir && <small className="muted">{size(e.size)}</small>}
          </button>
          {e.dir && isOpen && (tree[path] ? <ul className="files-list files-sub">{rows(path, depth + 1)}</ul> : <p className="muted files-loading">Loading…</p>)}
        </li>
      );
    });

  const reading = focusView && file !== null;

  return (
    <div className={`files ${reading ? "files-reading" : ""}`}>
      {lightbox.node}
      <div className="files-bar">
        {reading ? (
          <>
            <button type="button" className="ghost" onClick={() => setFile(null)}>Back to files</button>
            <code title={file.path}>{file.path}</code>
            {!file.image && !file.binary && <label className="files-wrap field-hint"><input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> Wrap lines</label>}
          </>
        ) : (
          <>
            <code>{project}</code>
            <button type="button" className="ghost" disabled={open.size === 0} onClick={() => setOpen(new Set())}>Collapse all</button>
          </>
        )}
      </div>
      {!reading && <input type="search" className="files-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search files and folders by name" aria-label="Search files and folders" />}
      {error && <p className="reply-error" role="alert">{error}</p>}
      <div className="files-body">
        {!reading && hits !== null && (
          <ul className="files-list" aria-label="Search results">
            {hits.length === 0 && <li className="muted">Nothing matches.</li>}
            {hits.map((h) => (
              <li key={h.path}>
                <button type="button" className={`files-entry ${file?.path === h.path ? "files-on" : ""}`} onClick={() => openHit(h)}>
                  {h.dir ? <FolderIcon size={14} /> : <span className="files-dot" aria-hidden="true" />}
                  <span>{h.path}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!reading && hits === null && <ul className="files-list" aria-label="Files">
          {!tree[""] && !error && <li className="muted">Loading…</li>}
          {tree[""]?.length === 0 && <li className="muted">Empty folder.</li>}
          {rows("", 0)}
        </ul>}
        <div className="files-view">
          {!file && <p className="muted">Pick a file to read it. This is read-only. Secrets such as .env files and keys are never shown.</p>}
          {file?.image && (
            <figure className="files-image">
              <button type="button" className="attach-open files-image-open" onClick={() => lightbox.open(`data:${file.image!.media_type};base64,${file.image!.data}`, file.path)} aria-label={`View ${file.path} full size`} title="Click to enlarge">
                <img src={`data:${file.image.media_type};base64,${file.image.data}`} alt={file.path} />
              </button>
              <figcaption className="field-hint">{file.path}</figcaption>
            </figure>
          )}
          {file && !file.image && file.binary && <p className="muted">{file.path} is not a text file.</p>}
          {file && !file.image && !file.binary && (
            <>
              {file.truncated && <p className="field-hint">Showing the first 512 KB</p>}
              <pre className={`files-text ${wrap ? "files-wrapped" : ""}`}>{file.text}</pre>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
