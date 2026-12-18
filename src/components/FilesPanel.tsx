import { useEffect, useState } from "react";
import { projectFile, projectFind, projectTree, type FileEntry, type FileHit, type FileView } from "../api";
import { FolderIcon } from "./Icons";
import { useLightbox } from "./Lightbox";

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function FilesPanel({ project, focusView = false }: { project: string; focusView?: boolean }) {
  const [dir, setDir] = useState("");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState("");
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<FileHit[] | null>(null);
  const lightbox = useLightbox();

  useEffect(() => { setDir(""); setFile(null); setQuery(""); }, [project]);
  useEffect(() => {
    const q = query.trim();
    if (!q) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => projectFind(project, q).then((h) => live && setHits(h)).catch((e) => live && setError(String(e))), 150);
    return () => { live = false; clearTimeout(t); };
  }, [project, query]);
  useEffect(() => {
    let live = true;
    setError("");
    setEntries(null);
    projectTree(project, dir).then((e) => live && setEntries(e)).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [project, dir]);

  const open = (entry: FileEntry) => {
    setError("");
    if (entry.dir) { setFile(null); setDir(join(dir, entry.name)); return; }
    projectFile(project, join(dir, entry.name)).then(setFile).catch((e) => setError(String(e)));
  };
  const openHit = (hit: FileHit) => {
    setError("");
    if (hit.dir) { setFile(null); setQuery(""); setDir(hit.path); return; }
    projectFile(project, hit.path).then(setFile).catch((e) => setError(String(e)));
  };
  const up = () => { setFile(null); setDir(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : ""); };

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
            <button type="button" className="ghost" disabled={!dir} onClick={up}>Up</button>
            <code>{project}/{dir}</code>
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
          {entries === null && !error && <li className="muted">Loading…</li>}
          {entries?.length === 0 && <li className="muted">Empty folder.</li>}
          {entries?.map((e) => (
            <li key={e.name}>
              <button type="button" className={`files-entry ${file?.path === join(dir, e.name) ? "files-on" : ""}`} onClick={() => open(e)}>
                {e.dir ? <FolderIcon size={14} /> : <span className="files-dot" aria-hidden="true" />}
                <span>{e.name}</span>
                {!e.dir && <small className="muted">{size(e.size)}</small>}
              </button>
            </li>
          ))}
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
