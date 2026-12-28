import { useCallback, useEffect, useState } from "react";
import { groupMove, groupRename, projectGroups, projectMissing, workspaceProjects, type Groups, type MissingProject, type Project, projectHide, projectShow, workspaceAddRoot } from "../api";
import { NO_GROUP, groupColor, groupLabel } from "../features/groups";
import { ChevronIcon } from "./Icons";

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export function GroupsCard() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [g, setG] = useState<Groups>({ labels: {}, moves: {} });
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");
  const [closed, setClosed] = useState<string[]>([]);
  const [missing, setMissing] = useState<MissingProject[]>([]);
  const load = useCallback(() => { workspaceProjects(true).then(setProjects).catch(() => {}); projectMissing().then(setMissing).catch(() => {}); projectGroups().then(setG).catch(() => {}); }, []);
  useEffect(load, [load]);
  const keys = [...new Set([...projects.map((p) => p.group), ...Object.values(g.moves), ...Object.keys(g.labels)])].filter(Boolean).sort((a, b) => Number(a === NO_GROUP) - Number(b === NO_GROUP) || groupLabel(a, g).localeCompare(groupLabel(b, g)));
  const run = (p: Promise<Groups>) => p.then((n) => { setG(n); setError(""); load(); window.dispatchEvent(new Event("agentpulse-groups")); }).catch((e) => setError(String(e)));
  const addGroup = () => {
    const k = slug(fresh);
    if (!k) return;
    run(groupRename(k, fresh.trim()));
    setFresh("");
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Project groups</h2>
        <span className="muted">{projects.filter((p) => !p.hidden).length} shown{projects.some((p) => p.hidden) ? ` · ${projects.filter((p) => p.hidden).length} hidden` : ""}</span>
      </div>
      <p className="muted">Projects are sorted by the GitHub account in their git remote (the SSH profile name, such as personal or work, else the owner). Rename a group or move a project if the guess is wrong. Hiding a project removes it from Home, the chat list and the floating window; nothing is deleted.</p>
      <div className="grp-find">
        <p className="muted">Only projects you have chatted in or added are listed. To list every repository and solution inside a folder, choose that folder.</p>
        <button type="button" className="ghost" onClick={() => workspaceAddRoot().then((added) => { if (added) { load(); window.dispatchEvent(new Event("agentpulse-groups")); } }).catch((e) => setError(String(e)))}>Choose folder…</button>
      </div>
      {keys.map((k) => (
        <div key={k} className="grp-block">
          <div className="grp-head">
            <i className="gt-dot" style={{ background: groupColor(k) }} aria-hidden="true" />
            <input className="text-input" defaultValue={groupLabel(k, g)} key={groupLabel(k, g)} maxLength={30} aria-label={`Name of group ${k}`} onBlur={(e) => { const v = e.target.value.trim(); if (v !== groupLabel(k, g)) run(groupRename(k, v)); }} />
          <button type="button" className="grp-toggle2" aria-expanded={!closed.includes(k)} onClick={() => setClosed((c) => c.includes(k) ? c.filter((x) => x !== k) : [...c, k])}>
            {projects.filter((p) => p.group === k).length} projects
            <span className={`files-chev ${closed.includes(k) ? "" : "files-chev-open"}`} aria-hidden="true"><ChevronIcon size={14} /></span>
          </button>
          </div>
          {!closed.includes(k) && projects.filter((p) => p.group === k).map((p) => (
            <div key={p.name} className={`grp-row ${p.hidden ? "grp-hidden" : ""}`}>
              <span className="grp-name">{p.name}{p.hidden && <em> · hidden</em>}<span className="grp-path" title={p.path}>{p.path}</span></span>
              <select className="text-input" value={p.group} aria-label={`Group of ${p.name}`} onChange={(e) => run(groupMove(p.name, e.target.value))}>
                {keys.map((o) => <option key={o} value={o}>{groupLabel(o, g)}</option>)}
              </select>
              <button type="button" className="btn" title={p.hidden ? "Show this project again on Home, in the chat list and in the floating window." : "Hide this project from Home, the chat list and the floating window. Nothing is deleted: its files and chat logs stay where they are."} onClick={() => (p.hidden ? projectShow(p.name) : projectHide(p.name)).then(() => { load(); window.dispatchEvent(new Event("agentpulse-groups")); }).catch((e) => setError(String(e)))}>{p.hidden ? "Show" : "Hide"}</button>
            </div>
          ))}
        </div>
      ))}
      {missing.length > 0 && (
        <div className="grp-block">
          <h4>Folders that no longer exist</h4>
          <p className="sh-s sh-t3">Chats ran in these folders, but they were moved or deleted, so they are not listed as projects. Add the new folder from Home to bring the project back.</p>
          {missing.map((m) => <p key={`${m.name}${m.path}`} className="grp-row"><span className="grp-name">{m.name}<span className="grp-path" title={m.path}>{m.path}</span></span></p>)}
        </div>
      )}
      <div className="grp-new">
        <input className="text-input" value={fresh} onChange={(e) => setFresh(e.target.value)} placeholder="New group, such as Client work" maxLength={30} aria-label="New group name" onKeyDown={(e) => { if (e.key === "Enter") addGroup(); }} />
        <button type="button" className="ghost" disabled={!slug(fresh)} onClick={addGroup}>Add group</button>
      </div>
      {error && <p className="sh-error" role="alert">{error}</p>}
    </section>
  );
}
