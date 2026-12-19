import { useEffect, useRef, useState } from "react";
import { workspaceAddFolder, workspaceAddRoot, workspaceClone, workspaceRemoveRoot, workspaceRoots } from "../api";
import { CloseIcon, FolderIcon } from "./Icons";

type Props = { focus: "add" | "clone" | "roots"; onClose: () => void; onAdded: (name: string | null) => void };

const FOCUSABLE = 'button:not([disabled]), input:not([disabled])';

export function AddProjectDialog({ focus, onClose, onAdded }: Props) {
  const [roots, setRoots] = useState<string[]>([]);
  const [repo, setRepo] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const repoInput = useRef<HTMLInputElement>(null);

  const loadRoots = () => { workspaceRoots().then(setRoots).catch(() => {}); };
  useEffect(loadRoots, []);
  useEffect(() => {
    const back = document.activeElement;
    requestAnimationFrame(() => {
      if (focus === "clone") repoInput.current?.focus();
      else panel.current?.querySelector<HTMLElement>(focus === "roots" ? ".ap-roots button" : "button.sh-btn")?.focus();
    });
    return () => { if (back instanceof HTMLElement) back.focus(); };
  }, [focus]);

  const guard = (what: string, work: Promise<unknown>) => {
    setBusy(what);
    setError("");
    work.catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    if (e.key !== "Tab" || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="ap-layer" onKeyDown={onKeyDown}>
      <div className="nd-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="ap-panel sh-glass" role="dialog" aria-modal="true" aria-labelledby="ap-title">
        <header className="ap-head">
          <span id="ap-title" className="ap-title">Add a project</span>
          <button type="button" className="sh-icon-btn" onClick={onClose} aria-label="Close"><CloseIcon size={14} /></button>
        </header>
        <section className="ap-sec">
          <div className="ap-row">
            <div>
              <div className="ap-name">A folder on this PC</div>
              <div className="sh-s sh-t3">Any folder. It shows up here and in voice commands.</div>
            </div>
            <button type="button" className="sh-btn sh-pri" disabled={!!busy} onClick={() => guard("add", workspaceAddFolder().then((p) => { if (p) onAdded(p.name); }))}>
              {busy === "add" ? "Choosing…" : "Choose folder"}
            </button>
          </div>
        </section>
        <section className="ap-sec">
          <label className="ap-name" htmlFor="ap-repo">Clone from GitHub</label>
          <form className="ap-row" onSubmit={(e) => { e.preventDefault(); if (repo.trim()) guard("clone", workspaceClone(repo).then((p) => { if (p) { setRepo(""); onAdded(p.name); } })); }}>
            <input id="ap-repo" ref={repoInput} className="sh-input" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/name or https://github.com/owner/name" spellCheck={false} />
            <button type="submit" className="sh-btn" disabled={!!busy || !repo.trim()}>{busy === "clone" ? "Cloning…" : "Clone"}</button>
          </form>
          <div className="sh-s sh-t3">You pick where it goes. Only github.com, with your own Git sign-in for private repositories.</div>
        </section>
        <section className="ap-sec ap-roots">
          <div className="ap-row">
            <div>
              <div className="ap-name">Where Jharoka looks for projects</div>
              <div className="sh-s sh-t3">Every git repository up to two levels inside these folders becomes a project.</div>
            </div>
            <button type="button" className="sh-btn" disabled={!!busy} onClick={() => guard("root", workspaceAddRoot().then(loadRoots))}>Add folder</button>
          </div>
          {roots.length === 0 ? <div className="sh-s sh-t3">No folders yet.</div> : (
            <ul className="ap-list">
              {roots.map((r) => (
                <li key={r}>
                  <FolderIcon size={14} />
                  <span className="sh-mono" title={r}>{r}</span>
                  <button type="button" className="sh-link" disabled={!!busy} onClick={() => guard("remove", workspaceRemoveRoot(r).then(loadRoots))} aria-label={`Stop looking in ${r}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {error && <p className="sh-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
