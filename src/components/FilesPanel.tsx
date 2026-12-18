import { useEffect, useState } from "react";
import { projectFile, projectTree, type FileEntry, type FileView } from "../api";
import { FolderIcon } from "./Icons";

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function FilesPanel({ project }: { project: string }) {
  const [dir, setDir] = useState("");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { setDir(""); setFile(null); }, [project]);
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
  const up = () => { setFile(null); setDir(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : ""); };

  return (
    <div className="files">
      <div className="files-bar">
        <button type="button" className="ghost" disabled={!dir} onClick={up}>Up</button>
        <code>{project}/{dir}</code>
      </div>
      {error && <p className="reply-error" role="alert">{error}</p>}
      <div className="files-body">
        <ul className="files-list" aria-label="Files">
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
        </ul>
        <div className="files-view">
          {!file && <p className="muted">Pick a file to read it. This is read-only. Secrets such as .env files and keys are never shown.</p>}
          {file?.image && (
            <figure className="files-image">
              <img src={`data:${file.image.media_type};base64,${file.image.data}`} alt={file.path} />
              <figcaption className="field-hint">{file.path}</figcaption>
            </figure>
          )}
          {file && !file.image && file.binary && <p className="muted">{file.path} is not a text file.</p>}
          {file && !file.image && !file.binary && (
            <>
              <p className="field-hint">{file.path}{file.truncated && " · showing the first 512 KB"}</p>
              <pre className="files-text">{file.text}</pre>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
